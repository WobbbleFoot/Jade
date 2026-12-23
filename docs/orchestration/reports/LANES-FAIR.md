# LANES-FAIR: a full media queue refuses its oldest request (platform, 2026-12-23)
Branch `agent/platform/LANES-FAIR` from master/BATCH-272 (e10d7de01).

## What changed (`protocols/media.rs`, `protocols/mod.rs`)
1. **A full lane refuses the request that has waited longest**, and the new one queues. Before, the new one got the 503. Requests being sent are never refused.
2. **The first queue (`looks`) is bounded the same way:** 4096 may wait, as many tiny files as the lane for small answers takes. So a card that was within the limits before still is.
3. The one shared pace count is untouched. `ReadSlots` is now the queue itself, because a tokio channel can't drop its oldest waiter.

## Tests
| Test | Before (newest refused, `looks` unbounded) | Now |
|---|---|---|
| `a_full_queue_refuses_its_oldest_request_not_the_newest`: 40 requests for one 8 MiB file, then a small picture | red: the picture is the one refused | the 9th request is refused (8 are being sent); the picture is answered in its turn |
| `many_tiny_files_do_not_shut_the_door_on_the_next_card`: 100,000 requests, then one | red: 100,000 looks go first | at most 5,000 do |

- "Before" is the new code with the old rules put back, since the old functions had another shape.
- Two existing tests were adapted to the new functions. They still check who is let in, who waits, who is refused and that everything is given back; one now covers `looks` too.
- `protocols::`: 82 of 82. clippy `-D warnings`: clean. `card_media_proof` in WebKitGTK: 6 of 6.

## Peak memory: a longer tail
80 requests for a 1 GiB file, the two builds run in turn, in MiB (test limit 1024):

| | Runs | Median | Range |
|---|---|---|---|
| Before | 10 | about 630 | 523 to 689 |
| Now | 9 | about 634 | 607 to 951 |

Four more runs of the new build, earlier and under more load, gave 656 to 871. The middle is the same, the highest runs are higher. I don't know why; other requests survive now (the last ones instead of the first). The test could go over its limit on a slow machine. I left the limit alone.

## Limits
- **A card that keeps flooding can still push the picture out.** The picture is safe until 256 MiB of newer small requests arrive before its turn; then it is the oldest. Refusing the oldest of the largest requests first would protect small pictures from that. Not built.
- The picture still waits its turn: behind a full lane that is up to about 8 s.
- Not run on Windows or macOS.
