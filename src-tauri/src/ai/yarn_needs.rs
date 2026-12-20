//! A pattern's yarn as the model reads it: the sizes, each yarn named, and
//! how much of it each size takes.
//!
//! The model is asked for the amounts as the pattern writes them (in metres,
//! yards, grams or balls) and the ball's figures, and the sums are done here,
//! where they can be tested: a model asked to convert "4 (5, 5, 6) skeins of
//! 400 m" gets it wrong often enough. Everything is clamped, since a reply is
//! untrusted text: a handful of sizes and yarns, short names, sane numbers.

use crate::models::{PatternYarn, YarnNeeds};

/// The most sizes, and yarns, a pattern is taken to have.
pub const MAX_SIZES: usize = 12;
pub const MAX_YARNS: usize = 6;

/// Words that make a yarn a fluffy one with a halo, when the model does not say.
const HALO_WORDS: &[&str] = &["mohair", "kid silk", "kid-silk", "kidsilk", "brushed", "suri", "angora", "fluff"];

/// Whether a name is a fluffy yarn's: kid mohair, brushed alpaca and the like.
pub fn halo_by_name(name: &str) -> bool {
    let lower = name.to_lowercase();
    HALO_WORDS.iter().any(|w| lower.contains(w))
}

/// A number from the reply: a number, or a string with one in it ("1,200",
/// "2.5", "400 m"). A comma followed by exactly three digits is thousands,
/// any other is a decimal comma. 0 for anything else.
fn number(v: Option<&serde_json::Value>) -> f64 {
    let n = match v {
        Some(serde_json::Value::Number(n)) => n.as_f64().unwrap_or(0.0),
        Some(serde_json::Value::String(s)) => {
            let t: String = s.trim().chars().take_while(|c| c.is_ascii_digit() || matches!(c, ',' | '.' | ' ')).collect();
            let t = t.replace(' ', "");
            let t = match t.rfind(',') {
                Some(i) if t.len() - i - 1 == 3 && !t.contains('.') => t.replace(',', ""),
                Some(_) => t.replace(',', "."),
                None => t,
            };
            t.parse::<f64>().unwrap_or(0.0)
        }
        _ => 0.0,
    };
    if n.is_finite() && n > 0.0 { n } else { 0.0 }
}

fn text(v: Option<&serde_json::Value>, max: usize) -> String {
    v.and_then(|v| v.as_str()).map(|s| s.trim().chars().take(max).collect::<String>().trim().to_string()).unwrap_or_default()
}

/// Reads the reply's `sizes` and `yarns`. Empty when it has neither.
pub fn parse(value: &serde_json::Value) -> YarnNeeds {
    let sizes: Vec<String> = match value.get("sizes") {
        Some(serde_json::Value::Array(items)) => items
            .iter()
            .map(|i| match i {
                serde_json::Value::Number(n) => n.to_string(),
                other => text(Some(other), 30),
            })
            .collect(),
        _ => Vec::new(),
    };
    let yarns = match value.get("yarns") {
        Some(serde_json::Value::Array(items)) => items.iter().filter_map(yarn).collect(),
        _ => Vec::new(),
    };
    tidy(&YarnNeeds { sizes, yarns })
}

/// One yarn of the reply, its amounts worked out in metres and grams.
fn yarn(v: &serde_json::Value) -> Option<PatternYarn> {
    if !v.is_object() {
        return None;
    }
    let ball_metres = match number(v.get("ballMetres")) {
        0.0 => number(v.get("ballYards")) * 0.9144,
        m => m,
    };
    let ball_grams = number(v.get("ballGrams"));
    let unit = text(v.get("unit"), 20).to_lowercase();
    let amounts: Vec<f64> = match v.get("amounts") {
        Some(serde_json::Value::Array(items)) => items.iter().map(|i| number(Some(i))).collect(),
        Some(other) => vec![number(Some(other))],
        None => Vec::new(),
    };
    let (mut metres, mut grams) = (Vec::new(), Vec::new());
    for n in amounts {
        let (m, g) = if unit.starts_with('m') {
            (n, if ball_metres > 0.0 { n / ball_metres * ball_grams } else { 0.0 })
        } else if unit.starts_with("y") {
            let m = n * 0.9144;
            (m, if ball_metres > 0.0 { m / ball_metres * ball_grams } else { 0.0 })
        } else if unit.starts_with('g') {
            (if ball_grams > 0.0 { n / ball_grams * ball_metres } else { 0.0 }, n)
        } else if ["ball", "skein", "hank", "cake", "cone", "unit"].iter().any(|w| unit.starts_with(w)) {
            (n * ball_metres, n * ball_grams)
        } else {
            (0.0, 0.0)
        };
        metres.push(m);
        grams.push(g);
    }
    let name = text(v.get("name"), 120);
    let halo = matches!(v.get("halo"), Some(serde_json::Value::Bool(true))) || halo_by_name(&name);
    Some(PatternYarn {
        name,
        weight: text(v.get("weight"), 40),
        weight_family: String::new(),
        metres_per_ball: ball_metres,
        grams_per_ball: ball_grams,
        halo,
        metres,
        grams,
    })
}

fn clamp(n: f64, max: f64) -> f64 {
    if n.is_finite() && n > 0.0 { n.min(max).round() } else { 0.0 }
}

/// A pattern's yarn needs made safe to keep: at most MAX_SIZES sizes and
/// MAX_YARNS yarns, short texts, whole and sane numbers, every yarn's amounts
/// one per size (a single amount stands for every size), and the weight's
/// family derived, as a pattern's is. Used on the model's reply and on what
/// the frontend sends back.
pub fn tidy(needs: &YarnNeeds) -> YarnNeeds {
    let mut sizes: Vec<String> = needs
        .sizes
        .iter()
        .map(|s| s.trim().chars().take(30).collect::<String>())
        .filter(|s| !s.is_empty())
        .take(MAX_SIZES)
        .collect();
    let mut yarns: Vec<PatternYarn> = needs
        .yarns
        .iter()
        .take(MAX_YARNS)
        .map(|y| {
            let metres_per_ball = clamp(y.metres_per_ball, 20_000.0);
            let grams_per_ball = clamp(y.grams_per_ball, 5_000.0);
            let weight: String = y.weight.trim().chars().take(40).collect();
            let named = crate::yarn::family_of(&weight);
            let weight_family = if !named.is_empty() {
                named.to_string()
            } else if metres_per_ball > 0.0 && grams_per_ball > 0.0 {
                crate::yarn::family_by_metres((metres_per_ball * 100.0 / grams_per_ball).round() as u32).to_string()
            } else {
                String::new()
            };
            PatternYarn {
                name: y.name.trim().chars().take(120).collect(),
                weight,
                weight_family,
                metres_per_ball,
                grams_per_ball,
                halo: y.halo,
                metres: y.metres.iter().take(MAX_SIZES).map(|m| clamp(*m, 100_000.0)).collect(),
                grams: y.grams.iter().take(MAX_SIZES).map(|g| clamp(*g, 50_000.0)).collect(),
            }
        })
        // A yarn with neither a name nor an amount says nothing.
        .filter(|y| !y.name.is_empty() || y.metres.iter().chain(&y.grams).any(|n| *n > 0.0))
        .collect();
    // Amounts by place with no sizes named: the sizes are their places.
    let most = yarns.iter().map(|y| y.metres.len().max(y.grams.len())).max().unwrap_or(0);
    if sizes.is_empty() && most > 1 {
        sizes = (1..=most).map(|i| format!("Size {i}")).collect();
    }
    let count = sizes.len().max(1);
    for y in &mut yarns {
        for list in [&mut y.metres, &mut y.grams] {
            if list.len() == 1 && count > 1 {
                *list = vec![list[0]; count];
            }
            list.resize(count, 0.0);
            if list.iter().all(|n| *n == 0.0) {
                list.clear();
            }
        }
    }
    if yarns.is_empty() {
        sizes.clear();
    }
    YarnNeeds { sizes, yarns }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn balls_become_metres_and_grams_by_the_ball() {
        let n = parse(&json!({
            "sizes": ["S", "M", "L"],
            "yarns": [{"name": "Drops Alpaca", "weight": "fingering", "ballMetres": 167, "ballGrams": 50, "amounts": [4, 5, "6"], "unit": "balls"}]
        }));
        assert_eq!(n.sizes, vec!["S", "M", "L"]);
        let y = &n.yarns[0];
        assert_eq!(y.metres, vec![668.0, 835.0, 1002.0]);
        assert_eq!(y.grams, vec![200.0, 250.0, 300.0]);
        assert_eq!(y.weight_family, "fingering");
        assert!(!y.halo);
    }

    #[test]
    fn yards_metres_and_grams() {
        let n = parse(&json!({"yarns": [
            {"name": "A", "ballYards": 437, "ballGrams": 100, "amounts": [1000], "unit": "yards"},
            {"name": "B", "ballMetres": 400, "ballGrams": 100, "amounts": ["1,200"], "unit": "m"},
            {"name": "C", "ballMetres": 200, "ballGrams": 50, "amounts": [300], "unit": "g"},
            {"name": "D", "amounts": [300], "unit": "g"}
        ]}));
        assert_eq!(n.yarns[0].metres, vec![914.0]);
        assert_eq!(n.yarns[0].grams, vec![229.0]);
        assert_eq!(n.yarns[0].weight_family, "fingering", "400 m/100 g");
        assert_eq!(n.yarns[1].metres, vec![1200.0]);
        assert_eq!(n.yarns[1].grams, vec![300.0]);
        assert_eq!(n.yarns[2].metres, vec![1200.0]);
        assert!(n.yarns[3].metres.is_empty(), "grams alone: no metres");
        assert_eq!(n.yarns[3].grams, vec![300.0]);
        assert!(n.sizes.is_empty(), "one size");
    }

    #[test]
    fn one_amount_for_every_size_and_sizes_by_place() {
        let n = parse(&json!({"sizes": ["1", "2", "3"], "yarns": [{"name": "Kid Silk", "amounts": [2], "unit": "balls", "ballMetres": 210, "ballGrams": 25}]}));
        assert_eq!(n.yarns[0].metres, vec![420.0, 420.0, 420.0]);
        assert!(n.yarns[0].halo, "mohair by its name");
        let n = parse(&json!({"yarns": [{"name": "X", "amounts": [500, 600], "unit": "m"}]}));
        assert_eq!(n.sizes, vec!["Size 1", "Size 2"]);
        let n = parse(&json!({"sizes": ["S", "M"], "yarns": [{"name": "X", "amounts": [500, 600, 700], "unit": "m"}]}));
        assert_eq!(n.yarns[0].metres, vec![500.0, 600.0], "no more amounts than sizes");
    }

    #[test]
    fn the_reply_is_clamped() {
        let long = "x".repeat(500);
        let many: Vec<_> = (0..20).map(|i| json!({"name": format!("Y{i}"), "amounts": [1e12], "unit": "m"})).collect();
        let n = parse(&json!({"sizes": (0..40).map(|i| i.to_string()).collect::<Vec<_>>(), "yarns": many}));
        assert_eq!(n.sizes.len(), MAX_SIZES);
        assert_eq!(n.yarns.len(), MAX_YARNS);
        assert!(n.yarns.iter().all(|y| y.metres.iter().all(|m| *m <= 100_000.0)));
        let n = parse(&json!({"yarns": [{"name": long, "weight": "y".repeat(100), "amounts": [-5, "abc", null], "unit": "m"}]}));
        assert_eq!(n.yarns[0].name.chars().count(), 120);
        assert_eq!(n.yarns[0].weight.chars().count(), 40);
        assert!(n.yarns[0].metres.is_empty());
        assert!(parse(&json!({"sizes": ["S"], "yarns": "none"})).sizes.is_empty(), "sizes without a yarn say nothing");
        assert!(parse(&json!({"yarns": [{"name": "", "amounts": []}, 5, "x"]})).is_empty());
    }

    #[test]
    fn numbers_as_written() {
        assert_eq!(number(Some(&json!("1,200"))), 1200.0);
        assert_eq!(number(Some(&json!("2,5"))), 2.5);
        assert_eq!(number(Some(&json!("400 m"))), 400.0);
        assert_eq!(number(Some(&json!("1 350"))), 1350.0);
        assert_eq!(number(Some(&json!(-3))), 0.0);
    }
}
