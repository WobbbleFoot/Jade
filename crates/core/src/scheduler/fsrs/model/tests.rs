use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};

use super::*;

/// ANALYSIS §8.2 written out directly in f64, as the independent reference.
mod reference {
    pub fn factor(w: &[f64]) -> f64 {
        0.9f64.powf(1.0 / -w[20]) - 1.0
    }

    pub fn r(w: &[f64], t: f64, s: f64) -> f64 {
        (1.0 + factor(w) * t / s).powf(-w[20])
    }

    pub fn interval(w: &[f64], s: f64, dr: f64) -> f64 {
        s / factor(w) * (dr.powf(1.0 / -w[20]) - 1.0)
    }

    pub fn d0(w: &[f64], g: f64) -> f64 {
        w[4] - (w[5] * (g - 1.0)).exp() + 1.0
    }

    /// (S', D') after rating `g` with `t` days elapsed.
    pub fn next(w: &[f64], s: f64, d: f64, t: f64, g: f64) -> (f64, f64) {
        let d1 = d + -w[6] * (g - 3.0) * (10.0 - d) / 9.0;
        let d2 = (w[7] * d0(w, 4.0) + (1.0 - w[7]) * d1).clamp(1.0, 10.0);
        let s2 = if t == 0.0 {
            let mut sinc = (w[17] * (g - 3.0 + w[18])).exp() * s.powf(-w[19]);
            if g >= 2.0 {
                sinc = sinc.max(1.0);
            }
            s * sinc
        } else if g == 1.0 {
            let rr = r(w, t, s);
            let f =
                w[11] * d.powf(-w[12]) * ((s + 1.0).powf(w[13]) - 1.0) * (w[14] * (1.0 - rr)).exp();
            f.min(s / (w[17] * w[18]).exp())
        } else {
            let rr = r(w, t, s);
            let hard = if g == 2.0 { w[15] } else { 1.0 };
            let easy = if g == 4.0 { w[16] } else { 1.0 };
            s * (w[8].exp()
                * (11.0 - d)
                * s.powf(-w[9])
                * ((w[10] * (1.0 - rr)).exp() - 1.0)
                * hard
                * easy
                + 1.0)
        };
        (s2.clamp(0.001, 36500.0), d2)
    }
}

fn w64() -> Vec<f64> {
    DEFAULT_PARAMS.iter().map(|&v| f64::from(v)).collect()
}

fn close(a: f32, b: f64, what: &str) {
    let tol = 1e-4 * b.abs().max(1.0);
    assert!((f64::from(a) - b).abs() <= tol, "{what}: {a} vs {b}");
}

fn mem(stability: f32, difficulty: f32) -> Option<FsrsMemoryState> {
    Some(FsrsMemoryState {
        stability,
        difficulty,
    })
}

fn items(next: &FsrsNextStates) -> [FsrsItemState; 4] {
    [next.again, next.hard, next.good, next.easy]
}

/// ANALYSIS §8.2: the model matches the reference equations on random inputs (1e-4).
#[test]
fn model_matches_reference_equations_on_random_inputs() {
    let fsrs = Fsrs::new(&[]).unwrap();
    let w = w64();
    let mut rng = StdRng::seed_from_u64(7);
    for _ in 0..5_000 {
        let s: f32 = rng.random_range(0.01f32..400.0);
        let d: f32 = rng.random_range(1.0f32..10.0);
        let t: u32 = if rng.random_bool(0.2) {
            0
        } else {
            rng.random_range(1..800)
        };
        let dr: f32 = rng.random_range(0.7f32..0.99);
        let next = fsrs.next_states(mem(s, d), dr, t).unwrap();
        for (g, item) in items(&next).into_iter().enumerate() {
            let (rs, rd) =
                reference::next(&w, f64::from(s), f64::from(d), f64::from(t), (g + 1) as f64);
            close(item.memory.stability, rs, "stability");
            close(item.memory.difficulty, rd, "difficulty");
            close(
                item.interval,
                reference::interval(&w, rs, f64::from(dr)),
                "interval",
            );
        }
        close(
            fsrs.retrievability(t as f32, s),
            reference::r(&w, f64::from(t), f64::from(s)),
            "retrievability",
        );
    }
}

/// ANALYSIS §8.2: the `fsrs` 6.6.2 crate and the scalar port agree on random inputs
/// (new cards, same-day and multi-day reviews, every button), relative 1e-4.
#[test]
fn crate_matches_scalar_port_on_random_inputs() {
    let mut rng = StdRng::seed_from_u64(11);
    let param_sets: [Vec<f32>; 3] = [
        Vec::new(),
        DEFAULT_PARAMS[..19].to_vec(),
        DEFAULT_PARAMS.map(|v| v * 1.05).to_vec(),
    ];
    for params in &param_sets {
        let fsrs = Fsrs::new(params).unwrap();
        for _ in 0..3_000 {
            let state = if rng.random_bool(0.1) {
                None
            } else {
                mem(
                    rng.random_range(0.01f32..2_000.0),
                    rng.random_range(1.0f32..10.0),
                )
            };
            let t: u32 = if rng.random_bool(0.2) {
                0
            } else {
                rng.random_range(1..3_000)
            };
            let dr: f32 = rng.random_range(0.7f32..0.99);
            let ours = fsrs.next_states(state, dr, t).unwrap();
            let port = fsrs.port_next_states(state, dr, t);
            for (a, b) in items(&ours).into_iter().zip(items(&port)) {
                close(a.memory.stability, f64::from(b.memory.stability), "S");
                close(a.memory.difficulty, f64::from(b.memory.difficulty), "D");
                close(a.interval, f64::from(b.interval), "I");
            }
        }
    }
}

/// ANALYSIS §8.2: a new card starts at S0 = w[G−1], D0 = w4 − e^(w5·(G−1)) + 1 (clamped).
#[test]
fn new_card_initial_states() {
    let fsrs = Fsrs::new(&[]).unwrap();
    let w = w64();
    let next = fsrs.next_states(None, 0.9, 0).unwrap();
    for (g, item) in items(&next).into_iter().enumerate() {
        assert_eq!(item.memory.stability, DEFAULT_PARAMS[g]);
        let d0 = reference::d0(&w, (g + 1) as f64).clamp(1.0, 10.0);
        close(item.memory.difficulty, d0, "d0");
        // At DR 0.9 the interval equals the stability, by definition of S.
        close(item.interval, f64::from(DEFAULT_PARAMS[g]), "I(S, 0.9) = S");
    }
}

/// ANALYSIS §8.2 golden table, default params, DR 0.9: a new card gives 0/1/2/8 days; a
/// review card (S 10, D 5) answered 10 days later follows the reference, intervals ascending.
#[test]
fn golden_next_states_dr_090() {
    let fsrs = Fsrs::new(&[]).unwrap();
    let new = fsrs.next_states(None, 0.9, 0).unwrap();
    assert_eq!(items(&new).map(|i| i.interval.round() as u32), [0, 1, 2, 8]);

    let w = w64();
    let review = fsrs.next_states(mem(10.0, 5.0), 0.9, 10).unwrap();
    let ivls = items(&review).map(|i| i.interval.round() as u32);
    for (g, ivl) in ivls.into_iter().enumerate() {
        let (s, _) = reference::next(&w, 10.0, 5.0, 10.0, (g + 1) as f64);
        assert_eq!(ivl, s.round() as u32, "G={}", g + 1);
    }
    assert!(
        ivls[0] < ivls[1] && ivls[1] < ivls[2] && ivls[2] < ivls[3],
        "{ivls:?}"
    );
}

/// ANALYSIS §8.2 golden table at DR 0.8: intervals scale by
/// `(0.8^(1/decay) − 1) / (0.9^(1/decay) − 1)`.
#[test]
fn golden_next_states_dr_080() {
    let fsrs = Fsrs::new(&[]).unwrap();
    let w = w64();
    let ratio = (0.8f64.powf(1.0 / -w[20]) - 1.0) / reference::factor(&w);
    let next = fsrs.next_states(None, 0.8, 0).unwrap();
    for (g, item) in items(&next).into_iter().enumerate() {
        close(
            item.interval,
            f64::from(DEFAULT_PARAMS[g]) * ratio,
            "I(S0, 0.8)",
        );
    }
    let expected = [0.212, 1.2931, 2.3065, 8.2956].map(|s: f64| (s * ratio).round() as u32);
    assert_eq!(items(&next).map(|i| i.interval.round() as u32), expected);
}

/// ANALYSIS §8.2: a same-day review never lowers stability for G ≥ 2.
#[test]
fn same_day_success_never_lowers_stability() {
    let fsrs = Fsrs::new(&[]).unwrap();
    for s in [0.1f32, 1.0, 10.0, 100.0, 1000.0] {
        let next = fsrs.next_states(mem(s, 5.0), 0.9, 0).unwrap();
        assert!(next.hard.memory.stability >= s);
        assert!(next.good.memory.stability >= s);
        assert!(next.easy.memory.stability >= s);
    }
}

/// ANALYSIS §8.2 clamps: S ≤ 36 500 and D in 1..=10. The crate leaves the interval unclamped
/// (it can exceed 36 500 when DR < 0.9); the scheduler's maximum interval caps it (§8.3).
#[test]
fn clamps_hold() {
    let fsrs = Fsrs::new(&[]).unwrap();
    let next = fsrs.next_states(mem(36_000.0, 1.0), 0.7, 36_000).unwrap();
    assert!(next.easy.memory.stability <= S_MAX);
    let dr09 = fsrs.next_states(mem(36_000.0, 1.0), 0.9, 36_000).unwrap();
    assert!(dr09.easy.interval <= S_MAX * 1.0001);
    assert!(next.easy.memory.difficulty >= 1.0);
    let next = fsrs.next_states(mem(1.0, 10.0), 0.9, 1).unwrap();
    assert!(next.again.memory.difficulty <= 10.0);
}

/// ANALYSIS §8.3: older parameter sets upgrade; bad lengths and values are rejected.
#[test]
fn parameter_sets() {
    let five: Vec<f32> = DEFAULT_PARAMS[..19].to_vec();
    assert_eq!(Fsrs::new(&five).unwrap().decay(), 0.5);
    assert!(Fsrs::new(&[1.0; 5]).is_err());
    assert!(Fsrs::new(&[f32::NAN; 21]).is_err());
    assert_eq!(Fsrs::new(&DEFAULT_PARAMS).unwrap().decay(), 0.1542);
    assert!(Fsrs::allows_short_term(&[]));
    assert!(Fsrs::allows_short_term(&DEFAULT_PARAMS));
    assert!(Fsrs::allows_short_term(&five));
    assert!(!Fsrs::allows_short_term(&[0.5; 17]));
    let mut five_zero = five.clone();
    five_zero[17] = 0.0;
    assert!(!Fsrs::allows_short_term(&five_zero));
    // The same test for a 21-parameter set (Anki answering/mod.rs:525-527).
    for weight in [17, 18] {
        let mut six_zero = DEFAULT_PARAMS;
        six_zero[weight] = 0.0;
        assert!(!Fsrs::allows_short_term(&six_zero), "w{weight} = 0");
    }
}

/// ANALYSIS §8.3: the revlog factor stores difficulty as 100–1100.
#[test]
fn revlog_factor_from_difficulty() {
    assert_eq!(difficulty_revlog_factor(1.0), 100);
    assert_eq!(difficulty_revlog_factor(10.0), 1100);
    assert_eq!(difficulty_revlog_factor(5.5), 600);
}

/// The simulator gets the parameters the crate's model would use: clipping them first changes
/// nothing for the model, and the defaults are inside every range.
#[test]
fn clipped_params_are_the_ones_the_model_uses() {
    let defaults = Fsrs::new(&[]).unwrap();
    assert_eq!(defaults.clipped_params(), DEFAULT_PARAMS);
    let memory = Some(FsrsMemoryState {
        stability: 20.0,
        difficulty: 6.0,
    });
    for i in 0..21 {
        for value in [-1000.0, 1000.0] {
            let mut params = DEFAULT_PARAMS.to_vec();
            params[i] = value;
            let raw = Fsrs::new(&params).unwrap();
            let clipped = Fsrs::new(&raw.clipped_params()).unwrap();
            assert_ne!(clipped.clipped_params(), params);
            for (memory, days) in [(None, 0), (memory, 0), (memory, 25)] {
                assert_eq!(
                    raw.next_states(memory, 0.9, days).unwrap(),
                    clipped.next_states(memory, 0.9, days).unwrap(),
                    "w{i} = {value}"
                );
            }
        }
    }
}
