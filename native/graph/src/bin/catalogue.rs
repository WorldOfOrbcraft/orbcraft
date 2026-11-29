use flate2::read::GzDecoder;
use serde::Deserialize;
use serde_json::json;
use std::{
    collections::HashMap,
    env, fs,
    io::{BufRead, BufReader, BufWriter},
    path::Path,
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Taxon {
    id: String,
    parent_id: Option<String>,
    scientific_name: String,
    rank: String,
}
fn save(path: impl AsRef<Path>, value: &impl serde::Serialize) -> std::io::Result<()> {
    serde_json::to_writer(BufWriter::new(fs::File::create(path)?), value)?;
    Ok(())
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = env::args().collect();
    let catalogue = Path::new(&args[1]);
    let out = Path::new(&args[2]);
    let manifest: serde_json::Value =
        serde_json::from_reader(fs::File::open(catalogue.join("manifest.json"))?)?;
    let mut nodes = Vec::<Taxon>::new();
    for file in fs::read_dir(catalogue.join("hierarchy/nodes"))? {
        let reader = BufReader::new(GzDecoder::new(fs::File::open(file?.path())?));
        for line in reader.lines() {
            nodes.push(serde_json::from_str(&line?)?);
        }
    }
    nodes.sort_unstable_by(|a, b| {
        a.scientific_name
            .cmp(&b.scientific_name)
            .then(a.id.cmp(&b.id))
    });
    let ids: HashMap<_, _> = nodes
        .iter()
        .enumerate()
        .map(|(i, n)| (n.id.as_str(), i))
        .collect();
    assert_eq!(ids.len(), nodes.len());
    let mut children = vec![Vec::new(); nodes.len()];
    let mut order = Vec::new();
    for (i, n) in nodes.iter().enumerate() {
        match n.parent_id.as_ref().filter(|s| !s.is_empty()) {
            Some(id) => {
                children[*ids.get(id.as_str()).ok_or(format!("Missing parent {id}"))?].push(i)
            }
            None => order.push(i),
        }
    }
    let roots = order.len();
    let mut first = vec![0; nodes.len()];
    let mut pos = 0;
    while pos < order.len() {
        let i = order[pos];
        first[i] = order.len();
        order.extend_from_slice(&children[i]);
        pos += 1;
    }
    assert_eq!(order.len(), nodes.len());
    let mut index = vec![0; nodes.len()];
    for (j, &i) in order.iter().enumerate() {
        index[i] = j;
    }
    fs::create_dir_all(out.join("nodes"))?;
    fs::create_dir_all(out.join("search"))?;
    for (page, part) in order.chunks(512).enumerate() {
        let rows: Vec<_> = part
            .iter()
            .map(|&i| {
                let n = &nodes[i];
                json!([
                    n.id,
                    n.scientific_name,
                    n.rank,
                    n.parent_id
                        .as_ref()
                        .and_then(|p| ids.get(p.as_str()))
                        .map(|&p| index[p]),
                    first[i],
                    children[i].len()
                ])
            })
            .collect();
        save(out.join(format!("nodes/{page}.json")), &rows)?;
    }
    let mut names: Vec<_> = nodes
        .iter()
        .enumerate()
        .map(|(i, n)| (n.scientific_name.to_lowercase(), index[i]))
        .collect();
    names.sort_unstable();
    let mut bounds = Vec::new();
    for (page, part) in names.chunks(1024).enumerate() {
        bounds.push((&part[0].0, &part[part.len() - 1].0));
        save(out.join(format!("search/{page}.json")), &part)?;
    }
    save(
        out.join("catalogue.json"),
        &json!({"roots":roots,"count":nodes.len(),"pages":bounds,"release":manifest["releaseAlias"],"doi":manifest["doi"],"license":manifest["license"],"citation":manifest["citation"]}),
    )?;
    println!("{} nodes, {} roots", nodes.len(), roots);
    Ok(())
}
