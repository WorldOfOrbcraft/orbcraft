use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    env, fs,
};
#[derive(Deserialize)]
struct Tech {
    id: String,
    name: String,
    name_en: String,
    area: String,
    tier: u32,
    category: String,
    cost: serde_json::Value,
    prerequisites: Vec<String>,
    prereq_alts: Vec<Vec<String>>,
    #[serde(flatten)]
    extra: BTreeMap<String, serde_json::Value>,
}
#[derive(Serialize)]
struct Node<'a> {
    id: usize,
    key: &'a str,
    label: &'a str,
    english: &'a str,
    area: &'a str,
    category: &'a str,
    tier: u32,
    cost: &'a serde_json::Value,
    x: f64,
    y: f64,
    group: usize,
    #[serde(flatten)]
    extra: &'a BTreeMap<String, serde_json::Value>,
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = env::args().collect();
    let mut source: serde_json::Value = serde_json::from_slice(&fs::read(&args[1])?)?;
    let current = source.is_object();
    let mut techs: Vec<Tech> = serde_json::from_value(if current {
        source["techs"].take()
    } else {
        source.take()
    })?;
    techs.sort_by(|a, b| {
        (&a.area, &a.category, a.tier, &a.id).cmp(&(&b.area, &b.category, b.tier, &b.id))
    });
    let ids: HashMap<_, _> = techs.iter().enumerate().map(|(i, t)| (&t.id, i)).collect();
    let mut lanes = BTreeMap::new();
    for t in &techs {
        *lanes
            .entry((&t.area, &t.category))
            .or_insert_with(BTreeMap::new)
            .entry(t.tier)
            .or_insert(0usize) += 1;
    }
    let mut top = 0;
    let mut offsets = BTreeMap::new();
    for (lane, tiers) in lanes {
        offsets.insert(lane, top);
        top += tiers.values().max().unwrap() + 1;
    }
    let mut rows = BTreeMap::new();
    let mut nodes = Vec::new();
    let mut edges = Vec::new();
    for (i, t) in techs.iter().enumerate() {
        let row = rows.entry((&t.area, &t.category, t.tier)).or_insert(0);
        let y = (offsets[&(&t.area, &t.category)] + *row) as f64 * 32.;
        *row += 1;
        let group = match t.area.as_str() {
            "physics" => 1,
            "engineering" => 2,
            _ => 3,
        };
        nodes.push(Node {
            id: i,
            key: &t.id,
            label: &t.name,
            english: &t.name_en,
            area: &t.area,
            category: &t.category,
            tier: t.tier,
            cost: &t.cost,
            x: f64::from(t.tier) * 280.,
            y,
            group,
            extra: &t.extra,
        });
        let mut seen = HashSet::new();
        for key in t.prerequisites.iter().chain(t.prereq_alts.iter().flatten()) {
            if seen.insert(key) {
                let parent = ids.get(key).ok_or(format!("unknown prerequisite {key}"))?;
                let alt = t
                    .prereq_alts
                    .iter()
                    .position(|g| g.contains(key))
                    .map_or(0, |n| n + 1);
                edges.push((*parent, i, alt));
            }
        }
    }
    fs::write(
        &args[2],
        serde_json::to_vec(
            &serde_json::json!({"nodes":nodes,"edges":edges,"source":if current { "Stellaris game definitions" } else { "AgentMystia/StellarisTechTree" },"revision":if current {source["version"].as_str().unwrap()} else {"04144a6ed4e7451c2a2b701d0525fb409d68a441"},"files":source.get("files")}),
        )?,
    )?;
    Ok(())
}
