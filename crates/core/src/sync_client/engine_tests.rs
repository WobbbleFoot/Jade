//! Sync data engine tests (P13.03, SYNC_PROTOCOL §4.2): two clients and a server, all in-memory
//! collections, exchanging changes through the engine API in protocol order.

use athena_sync_types::conflict::Side;
use athena_sync_types::{Chunk, MAX_CHUNK_ROWS, RevlogRow};

use super::engine::{ApplyContext, Changed};
use crate::collection::Collection;
use crate::ids::{DeckId, NoteId, NotetypeId};
use crate::notetype::{
    CardTemplate, CardTemplateConfig, NoteField, Notetype, NotetypeConfig, NotetypeKind,
};
use crate::ops::Op;
use crate::time::FixedClock;

const T0: i64 = 1_710_000_000;

struct Device {
    col: Collection,
    clock: FixedClock,
    last_sync_usn: i32,
}

fn device() -> Device {
    let clock = FixedClock::at_secs(T0);
    Device {
        col: Collection::new_in_memory(clock.clone()).unwrap(),
        clock,
        // 0 = never synced (SYNC_PROTOCOL §4.1).
        last_sync_usn: 0,
    }
}

fn add_basic(col: &mut Collection) -> NotetypeId {
    let mut nt = Notetype {
        name: "Basic".into(),
        config: NotetypeConfig {
            kind: NotetypeKind::Normal,
            ..NotetypeConfig::default()
        },
        fields: ["Front", "Back"]
            .iter()
            .map(|&name| NoteField {
                name: name.into(),
                ..NoteField::default()
            })
            .collect(),
        templates: vec![CardTemplate {
            name: "Card 1".into(),
            config: CardTemplateConfig {
                q_format: "{{Front}}".into(),
                a_format: "{{Back}}".into(),
                ..CardTemplateConfig::default()
            },
            ..CardTemplate::default()
        }],
        ..Notetype::default()
    };
    col.transact(Op::AddNotetype, |col| col.add_notetype_inner(&mut nt))
        .unwrap();
    nt.id
}

fn add_note(col: &mut Collection, nt: NotetypeId, front: &str) -> NoteId {
    let mut note = col.new_note(nt).unwrap();
    note.fields = vec![front.into(), "back".into()];
    col.add_note(&mut note, DeckId(1)).unwrap().output
}

fn edit_note(dev: &mut Device, id: NoteId, front: &str) {
    let mut note = dev.col.get_note(id).unwrap().unwrap();
    note.fields[0] = front.into();
    dev.col.update_note(&mut note).unwrap();
}

fn front(col: &Collection, id: NoteId) -> Option<String> {
    col.get_note(id).unwrap().map(|n| n.fields[0].clone())
}

/// One incremental sync in protocol order. Returns the new usn.
fn sync(dev: &mut Device, server: &mut Collection) -> i32 {
    let last = dev.last_sync_usn;
    // A sync's usn is never 0, so `last_sync_usn = 0` keeps meaning "never synced".
    let s = server.sync_meta().unwrap().usn.max(1);
    let srv_ctx = ApplyContext {
        side: Side::Server,
        last_sync_usn: last,
        stamp: Some(s),
    };
    let cli_ctx = ApplyContext {
        side: Side::Client,
        last_sync_usn: last,
        stamp: None,
    };
    let client = &mut dev.col;

    // 1–2. graves
    let server_graves = server.sync_graves(Changed::Since(last)).unwrap();
    client.sync_apply_graves(&server_graves, None).unwrap();
    let client_graves = client.sync_graves(Changed::Pending).unwrap();
    server.sync_apply_graves(&client_graves, Some(s)).unwrap();
    // 3. small objects: the server answers with its changes from before the client's.
    let client_small = client.sync_small_changes(Changed::Pending).unwrap();
    let server_small = server.sync_small_changes(Changed::Since(last)).unwrap();
    server.sync_apply_small(&client_small, &srv_ctx).unwrap();
    client.sync_apply_small(&server_small, &cli_ctx).unwrap();
    // 4. chunks: ids are fixed before either side applies the other's.
    let server_ids = server.sync_changed_ids(Changed::Since(last)).unwrap();
    let client_ids = client.sync_changed_ids(Changed::Pending).unwrap();
    for seq in 0..server_ids.chunk_count() {
        let chunk = server.sync_chunk(&server_ids, seq).unwrap();
        client.sync_apply_chunk(&chunk, &cli_ctx).unwrap();
    }
    for seq in 0..client_ids.chunk_count() {
        let chunk = client.sync_chunk(&client_ids, seq).unwrap();
        server.sync_apply_chunk(&chunk, &srv_ctx).unwrap();
    }
    // 5. sanity
    assert_eq!(
        client.sync_sanity_counts().unwrap(),
        server.sync_sanity_counts().unwrap(),
        "sanity"
    );
    // 6. finish
    // The rows of this sync carry usn `s` on both sides; the server moves on to `s + 1`.
    server.sync_finish_server(s + 1).unwrap();
    client.sync_stamp_pending(s).unwrap();
    dev.last_sync_usn = s;
    s
}

/// A server seeded from device `a` (first sync of an empty server).
fn setup() -> (Collection, Device, Device, NotetypeId) {
    let mut server = Collection::new_in_memory(FixedClock::at_secs(T0)).unwrap();
    let mut a = device();
    let nt = add_basic(&mut a.col);
    sync(&mut a, &mut server);
    let mut b = device();
    sync(&mut b, &mut server);
    (server, a, b, nt)
}

#[test]
fn first_sync_uploads_everything_and_rescan_is_empty() {
    let (mut server, mut a, mut b, nt) = setup();
    assert!(
        b.col.storage.get_notetype(nt).unwrap().is_some(),
        "notetype reached b"
    );
    let n = add_note(&mut a.col, nt, "hello");
    assert_eq!(sync(&mut a, &mut server), 3);
    sync(&mut b, &mut server);
    assert_eq!(front(&b.col, n).as_deref(), Some("hello"));
    // Nothing pending after a sync; a second sync moves nothing.
    assert!(
        a.col
            .sync_changed_ids(Changed::Pending)
            .unwrap()
            .notes
            .is_empty()
    );
    assert!(
        a.col
            .sync_small_changes(Changed::Pending)
            .unwrap()
            .is_empty()
    );
    let ids = server
        .sync_changed_ids(Changed::Since(b.last_sync_usn))
        .unwrap();
    assert!(ids.notes.is_empty() && ids.cards.is_empty());
}

#[test]
fn different_objects_converge() {
    let (mut server, mut a, mut b, nt) = setup();
    let na = add_note(&mut a.col, nt, "from a");
    let nb = add_note(&mut b.col, nt, "from b");
    sync(&mut a, &mut server);
    sync(&mut b, &mut server);
    sync(&mut a, &mut server);
    for col in [&a.col, &b.col, &server] {
        assert_eq!(front(col, na).as_deref(), Some("from a"));
        assert_eq!(front(col, nb).as_deref(), Some("from b"));
    }
    assert_eq!(
        a.col.sync_sanity_counts().unwrap(),
        b.col.sync_sanity_counts().unwrap()
    );
}

#[test]
fn same_object_newer_mtime_wins_everywhere() {
    let (mut server, mut a, mut b, nt) = setup();
    let n = add_note(&mut a.col, nt, "v0");
    sync(&mut a, &mut server);
    sync(&mut b, &mut server);

    a.clock.advance_secs(100);
    edit_note(&mut a, n, "a edit");
    b.clock.advance_secs(200);
    edit_note(&mut b, n, "b edit (newer)");
    sync(&mut a, &mut server);
    sync(&mut b, &mut server);
    sync(&mut a, &mut server);
    for col in [&a.col, &b.col, &server] {
        assert_eq!(front(col, n).as_deref(), Some("b edit (newer)"));
    }

    // The older edit loses even when it syncs last.
    a.clock.advance_secs(1000);
    edit_note(&mut a, n, "a newest");
    b.clock.advance_secs(10);
    edit_note(&mut b, n, "b older");
    sync(&mut a, &mut server);
    sync(&mut b, &mut server);
    sync(&mut a, &mut server);
    for col in [&a.col, &b.col, &server] {
        assert_eq!(front(col, n).as_deref(), Some("a newest"));
    }
}

#[test]
fn deletions_propagate_through_graves() {
    let (mut server, mut a, mut b, nt) = setup();
    let keep = add_note(&mut a.col, nt, "keep");
    let gone = add_note(&mut a.col, nt, "gone");
    sync(&mut a, &mut server);
    sync(&mut b, &mut server);
    b.col.remove_notes(&[gone]).unwrap();
    sync(&mut b, &mut server);
    sync(&mut a, &mut server);
    for col in [&a.col, &b.col, &server] {
        assert_eq!(front(col, gone), None);
        assert!(front(col, keep).is_some());
    }
    assert_eq!(
        a.col.sync_sanity_counts().unwrap(),
        server.sync_sanity_counts().unwrap()
    );
}

#[test]
fn revlog_is_insert_or_ignore_and_chunks_page() {
    let mut server = Collection::new_in_memory(FixedClock::at_secs(T0)).unwrap();
    let ctx = ApplyContext {
        side: Side::Server,
        last_sync_usn: 0,
        stamp: Some(0),
    };
    let rows: Vec<RevlogRow> = (0..(MAX_CHUNK_ROWS as i64 + 20))
        .map(|i| RevlogRow {
            id: 1_000 + i,
            card_id: 7,
            usn: -1,
            button_chosen: 3,
            interval: 1,
            last_interval: 0,
            ease_factor: 2500,
            taken_millis: 1000,
            kind: 1,
        })
        .collect();
    let chunk = |rows: &[RevlogRow]| Chunk {
        revlog: rows.to_vec(),
        ..Chunk::default()
    };
    server
        .sync_apply_chunk(&chunk(&rows[..MAX_CHUNK_ROWS]), &ctx)
        .unwrap();
    server
        .sync_apply_chunk(&chunk(&rows[MAX_CHUNK_ROWS..]), &ctx)
        .unwrap();
    // Re-sending is harmless; a changed duplicate is ignored.
    let mut dup = rows[0].clone();
    dup.taken_millis = 9;
    server.sync_apply_chunk(&chunk(&[dup]), &ctx).unwrap();
    assert_eq!(
        server.sync_sanity_counts().unwrap().revlog,
        rows.len() as u64
    );

    let ids = server.sync_changed_ids(Changed::Since(-2)).unwrap();
    assert_eq!(ids.chunk_count(), 2);
    let first = server.sync_chunk(&ids, 0).unwrap();
    let second = server.sync_chunk(&ids, 1).unwrap();
    assert_eq!((first.revlog.len(), first.done), (MAX_CHUNK_ROWS, false));
    assert_eq!((second.revlog.len(), second.done), (20, true));
    assert_eq!(first.revlog[0].taken_millis, 1000);

    let mut too_big = chunk(&rows);
    too_big.seq = 0;
    assert!(server.sync_apply_chunk(&too_big, &ctx).is_err());
}

#[test]
fn a_failed_session_rolls_back_everything() {
    let (mut server, mut a, _b, nt) = setup();
    add_note(&mut a.col, nt, "never lands");
    let before = server.sync_sanity_counts().unwrap();
    let ids = a.col.sync_changed_ids(Changed::Pending).unwrap();
    let chunk = a.col.sync_chunk(&ids, 0).unwrap();
    let ctx = ApplyContext {
        side: Side::Server,
        last_sync_usn: a.last_sync_usn,
        stamp: Some(9),
    };
    let result: crate::error::Result<()> = server
        .transact(Op::SkipUndo, |col| {
            col.sync_apply_chunk(&chunk, &ctx)?;
            assert_eq!(col.sync_sanity_counts()?.notes, before.notes + 1);
            Err::<(), _>(crate::error::AppError::interrupted())
        })
        .map(|_| ());
    assert!(result.is_err());
    assert_eq!(server.sync_sanity_counts().unwrap(), before);
}

#[test]
fn notetype_field_count_change_needs_full_sync() {
    let (mut server, a, _b, nt) = setup();
    let mut small = a.col.sync_small_changes(Changed::Since(-2)).unwrap();
    let nt_row = small.notetypes.iter_mut().find(|n| n.id == nt.0).unwrap();
    nt_row.fields.pop();
    nt_row.mtime += 10;
    let ctx = ApplyContext {
        side: Side::Server,
        last_sync_usn: 0,
        stamp: Some(5),
    };
    let err = server.sync_apply_small(&small, &ctx).unwrap_err();
    assert!(err.message.contains("full sync"), "{err:?}");
}

// ---- SYNC-GRAVES: a grave also removes the revlog of its cards -------------------------

fn review(col: &mut Collection, card: crate::ids::CardId, id: i64) {
    let mut entry = crate::revlog::RevlogEntry {
        id: crate::ids::RevlogId(id),
        card_id: card,
        button_chosen: 3,
        interval: 1,
        ease_factor: 2500,
        taken_millis: 1000,
        ..crate::revlog::RevlogEntry::default()
    };
    col.transact(Op::AnswerCard, |col| col.add_revlog_entry(&mut entry))
        .unwrap();
}

fn revlog_of(col: &Collection, card: crate::ids::CardId) -> usize {
    col.get_revlog_for_card(card).unwrap().len()
}

#[test]
fn graves_remove_the_revlog_of_cards_and_of_notes_cards() {
    let (mut server, mut a, mut b, nt) = setup();
    let by_card = add_note(&mut a.col, nt, "by card");
    let by_note = add_note(&mut a.col, nt, "by note");
    let keep = add_note(&mut a.col, nt, "keep");
    let card_of = |col: &Collection, n| col.card_ids_of_note(n).unwrap()[0];
    let (c1, c2, c3) = (
        card_of(&a.col, by_card),
        card_of(&a.col, by_note),
        card_of(&a.col, keep),
    );
    for (i, c) in [c1, c2, c3].into_iter().enumerate() {
        review(&mut a.col, c, 5_000 + i as i64);
    }
    sync(&mut a, &mut server);
    sync(&mut b, &mut server);
    assert_eq!(b.col.sync_sanity_counts().unwrap().revlog, 3);

    a.col.remove_cards(&[c1]).unwrap();
    a.col.remove_notes(&[by_note]).unwrap();
    sync(&mut a, &mut server);
    sync(&mut b, &mut server);
    for col in [&a.col, &b.col, &server] {
        assert_eq!(revlog_of(col, c1), 0);
        assert_eq!(revlog_of(col, c2), 0);
        assert_eq!(revlog_of(col, c3), 1);
        assert_eq!(col.sync_sanity_counts().unwrap().revlog, 1);
    }
}

#[test]
fn a_chunk_revlog_row_of_a_graved_card_is_ignored_but_others_land() {
    let mut server = Collection::new_in_memory(FixedClock::at_secs(T0)).unwrap();
    server
        .sync_apply_graves(
            &athena_sync_types::Graves {
                cards: vec![42],
                ..Default::default()
            },
            Some(3),
        )
        .unwrap();
    let row = |id, card_id| RevlogRow {
        id,
        card_id,
        usn: -1,
        button_chosen: 3,
        interval: 1,
        last_interval: 0,
        ease_factor: 2500,
        taken_millis: 1000,
        kind: 1,
    };
    let ctx = ApplyContext {
        side: Side::Server,
        last_sync_usn: 0,
        stamp: Some(3),
    };
    let chunk = Chunk {
        revlog: vec![row(1, 42), row(2, 43)],
        ..Chunk::default()
    };
    server.sync_apply_chunk(&chunk, &ctx).unwrap();
    assert_eq!(server.sync_sanity_counts().unwrap().revlog, 1);
    assert_eq!(revlog_of(&server, crate::ids::CardId(42)), 0);
    assert_eq!(revlog_of(&server, crate::ids::CardId(43)), 1);
}

#[test]
fn a_revlog_row_for_a_graved_card_is_not_reinserted_as_an_orphan() {
    let (mut server, mut a, mut b, nt) = setup();
    let note = add_note(&mut a.col, nt, "doomed");
    let card = a.col.card_ids_of_note(note).unwrap()[0];
    sync(&mut a, &mut server);
    sync(&mut b, &mut server);
    // B reviews the card while A deletes it; A syncs first.
    review(&mut b.col, card, 7_000);
    a.col.remove_notes(&[note]).unwrap();
    sync(&mut a, &mut server);
    sync(&mut b, &mut server);
    for col in [&a.col, &b.col, &server] {
        assert_eq!(revlog_of(col, card), 0);
        assert_eq!(col.sync_sanity_counts().unwrap().revlog, 0);
    }
}
