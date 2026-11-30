use serde::Deserialize;
use std::{
    cell::RefCell,
    collections::{HashMap, HashSet},
};
#[derive(Deserialize)]
struct Node {
    id: u32,
    label: String,
    #[serde(default)]
    parent: Option<u32>,
    #[serde(default)]
    x: f64,
    #[serde(default)]
    y: f64,
    #[serde(default)]
    group: u32,
}
#[derive(Deserialize, Default)]
struct Scene {
    nodes: Vec<Node>,
    #[serde(default)]
    edges: Vec<(u32, u32, u32)>,
    #[serde(default)]
    tree: bool,
}
const EDGE_BATCH: usize = 64;
struct Bounds {
    left: f64,
    right: f64,
    top: f64,
    bottom: f64,
}
impl Bounds {
    fn empty() -> Self {
        Self {
            left: f64::INFINITY,
            right: f64::NEG_INFINITY,
            top: f64::INFINITY,
            bottom: f64::NEG_INFINITY,
        }
    }
    fn include(&mut self, n: &Node) {
        self.left = self.left.min(n.x);
        self.right = self.right.max(n.x);
        self.top = self.top.min(n.y);
        self.bottom = self.bottom.max(n.y);
    }
}
#[derive(Default)]
struct View {
    scene: Scene,
    ids: HashMap<u32, usize>,
    order: Vec<usize>,
    incoming: HashMap<u32, Vec<u32>>,
    outgoing: HashMap<u32, Vec<u32>>,
    edge_bounds: Vec<Bounds>,
    marked: HashSet<(u32, u32)>,
    selected: Option<u32>,
    x: f64,
    y: f64,
    k: f64,
    label_cell: f64,
    input: Vec<u8>,
}
thread_local! {static VIEW:RefCell<View>=RefCell::new(View{k:1.,label_cell:150.,..View::default()});}
#[link(wasm_import_module = "canvas")]
extern "C" {
    fn node(id: u32, x: f64, y: f64, color: u32, selected: u32);
    fn edge(x: f64, y: f64, a: f64, b: f64, kind: u32, highlight: u32);
    fn label(x: f64, y: f64, p: *const u8, len: usize);
}
impl View {
    fn load(&mut self, mut s: Scene) {
        let old = self.selected.and_then(|id| {
            self.ids
                .get(&id)
                .map(|&i| (self.scene.nodes[i].x, self.scene.nodes[i].y))
        });
        if s.tree {
            let mut kids: HashMap<Option<u32>, Vec<usize>> = HashMap::new();
            for (i, n) in s.nodes.iter().enumerate() {
                kids.entry(n.parent).or_default().push(i);
                if let Some(p) = n.parent {
                    s.edges.push((p, n.id, 0));
                }
            }
            fn place(
                i: usize,
                depth: u32,
                next: &mut f64,
                s: &mut Scene,
                kids: &HashMap<Option<u32>, Vec<usize>>,
            ) -> f64 {
                let id = s.nodes[i].id;
                let y = if let Some(children) = kids.get(&Some(id)) {
                    let first = place(children[0], depth + 1, next, s, kids);
                    let mut last = first;
                    for &j in &children[1..] {
                        last = place(j, depth + 1, next, s, kids);
                    }
                    (first + last) / 2.
                } else {
                    let y = *next;
                    *next += 32.;
                    y
                };
                s.nodes[i].x = f64::from(depth) * 240.;
                s.nodes[i].y = y;
                y
            }
            let mut next = 0.;
            if let Some(roots) = kids.get(&None) {
                for &i in roots {
                    place(i, 0, &mut next, &mut s, &kids);
                }
            }
        }
        self.ids = s.nodes.iter().enumerate().map(|(i, n)| (n.id, i)).collect();
        self.order = (0..s.nodes.len()).collect();
        self.order
            .sort_by(|&a, &b| s.nodes[a].y.total_cmp(&s.nodes[b].y));
        self.incoming.clear();
        self.outgoing.clear();
        self.edge_bounds.clear();
        for batch in s.edges.chunks_mut(EDGE_BATCH) {
            let mut bounds = Bounds::empty();
            for (a, b, _) in batch {
                self.incoming.entry(*b).or_default().push(*a);
                if !s.tree {
                    self.outgoing.entry(*a).or_default().push(*b);
                }
                // Resolve public IDs once. Drawing indexes directly into the scene.
                *a = self.ids[a] as u32;
                *b = self.ids[b] as u32;
                bounds.include(&s.nodes[*a as usize]);
                bounds.include(&s.nodes[*b as usize]);
            }
            self.edge_bounds.push(bounds);
        }
        self.scene = s;
        if let (Some((x, y)), Some(i)) = (old, self.selected.and_then(|id| self.ids.get(&id))) {
            self.x += x - self.scene.nodes[*i].x;
            self.y += y - self.scene.nodes[*i].y;
        }
        self.select(self.selected);
    }
    fn select(&mut self, id: Option<u32>) {
        self.selected = id;
        self.marked.clear();
        let Some(id) = id else { return };
        for forward in [false, true] {
            if forward && self.scene.tree {
                continue;
            }
            let adj = if forward {
                &self.outgoing
            } else {
                &self.incoming
            };
            let mut stack = vec![id];
            let mut seen = HashSet::new();
            while let Some(u) = stack.pop() {
                if !seen.insert(u) {
                    continue;
                }
                if let Some(next) = adj.get(&u) {
                    for &v in next {
                        self.marked.insert(if forward { (u, v) } else { (v, u) });
                        stack.push(v);
                    }
                }
            }
        }
    }
    fn screen(&self, n: &Node) -> (f64, f64) {
        ((n.x + self.x) * self.k, (n.y + self.y) * self.k)
    }
    fn range(&self, lo: f64, hi: f64) -> &[usize] {
        let at = |y: f64| {
            self.order
                .partition_point(|&i| self.scene.nodes[i].y < y / self.k - self.y)
        };
        &self.order[at(lo)..at(hi)]
    }
}
#[no_mangle]
pub extern "C" fn buffer(len: usize) -> *mut u8 {
    VIEW.with_borrow_mut(|v| {
        v.input.resize(len, 0);
        v.input.as_mut_ptr()
    })
}
#[no_mangle]
pub extern "C" fn load_scene() -> bool {
    VIEW.with_borrow_mut(|v| match serde_json::from_slice::<Scene>(&v.input) {
        Ok(s) => {
            let ids: HashSet<_> = s.nodes.iter().map(|n| n.id).collect();
            if ids.len() != s.nodes.len()
                || s.edges
                    .iter()
                    .any(|(a, b, _)| !ids.contains(a) || !ids.contains(b))
                || s.nodes.iter().any(|n| {
                    n.id > i32::MAX as u32
                        || (s.tree && n.parent.is_some_and(|p| !ids.contains(&p)))
                })
            {
                return false;
            }
            v.load(s);
            true
        }
        Err(_) => false,
    })
}
#[no_mangle]
pub extern "C" fn pan(dx: f64, dy: f64) {
    VIEW.with_borrow_mut(|v| {
        v.x += dx / v.k;
        v.y += dy / v.k;
    })
}
#[no_mangle]
pub extern "C" fn zoom(x: f64, y: f64, f: f64) {
    VIEW.with_borrow_mut(|v| {
        let old = v.k;
        v.k = (old * f).clamp(0.015, 8.);
        v.x += x * (1. / v.k - 1. / old);
        v.y += y * (1. / v.k - 1. / old);
    })
}
#[no_mangle]
pub extern "C" fn fit(w: f64, h: f64) {
    VIEW.with_borrow_mut(|v| {
        if v.order.is_empty() {
            return;
        }
        let mut xmin = f64::INFINITY;
        let mut ymin = f64::INFINITY;
        let mut xmax = f64::NEG_INFINITY;
        let mut ymax = f64::NEG_INFINITY;
        for n in &v.scene.nodes {
            xmin = xmin.min(n.x);
            ymin = ymin.min(n.y);
            xmax = xmax.max(n.x);
            ymax = ymax.max(n.y);
        }
        v.k = ((w - 40.) / (xmax - xmin + 140.))
            .min((h - 40.) / (ymax - ymin + 30.))
            .clamp(0.015, 1.);
        v.x = w / (2. * v.k) - (xmin + xmax + 100.) / 2.;
        v.y = h / (2. * v.k) - (ymin + ymax) / 2.;
    })
}
#[no_mangle]
pub extern "C" fn select(id: u32) {
    VIEW.with_borrow_mut(|v| v.select(Some(id)))
}
#[no_mangle]
pub extern "C" fn focus(id: u32, w: f64, h: f64) {
    VIEW.with_borrow_mut(|v| {
        if let Some(&i) = v.ids.get(&id) {
            v.k = 1.;
            v.x = w / 2. - v.scene.nodes[i].x;
            v.y = h / 2. - v.scene.nodes[i].y;
            v.select(Some(id));
        }
    })
}
#[no_mangle]
pub extern "C" fn pick(x: f64, y: f64) -> i32 {
    VIEW.with_borrow(|v| {
        v.range(y - 9., y + 9.)
            .iter()
            .filter_map(|&i| {
                let n = &v.scene.nodes[i];
                let (a, b) = v.screen(n);
                let d = (a - x).hypot(b - y);
                (d <= 9.).then_some((d, n.id))
            })
            .min_by(|a, b| a.0.total_cmp(&b.0))
            .map_or(-1, |v| v.1 as i32)
    })
}
#[no_mangle]
pub extern "C" fn label_density(density: f64) {
    VIEW.with_borrow_mut(|v| {
        v.label_cell = if density <= 0. {
            f64::INFINITY
        } else {
            150. / density.clamp(0.2, 2.)
        }
    });
}
#[no_mangle]
pub extern "C" fn draw(w: f64, h: f64) {
    VIEW.with_borrow(|v| unsafe {
        let right = w / v.k - v.x;
        let bottom = h / v.k - v.y;
        for (batch, bounds) in v.scene.edges.chunks(EDGE_BATCH).zip(&v.edge_bounds) {
            if bounds.right < -v.x
                || bounds.left > right
                || bounds.bottom < -v.y
                || bounds.top > bottom
            {
                continue;
            }
            for &(a, b, g) in batch {
                let source = &v.scene.nodes[a as usize];
                let target = &v.scene.nodes[b as usize];
                let (x, y) = v.screen(source);
                let (u, t) = v.screen(target);
                if x.max(u) >= 0. && x.min(u) <= w && y.max(t) >= 0. && y.min(t) <= h {
                    edge(
                        x,
                        y,
                        u,
                        t,
                        g,
                        u32::from(v.marked.contains(&(source.id, target.id))),
                    );
                }
            }
        }
        let mut occupied = HashSet::new();
        for &i in v.range(-10., h + 10.) {
            let n = &v.scene.nodes[i];
            let (x, y) = v.screen(n);
            if x < -8. || x > w + 8. {
                continue;
            }
            let chosen = v.selected == Some(n.id);
            node(n.id, x, y, n.group, chosen as u32);
            let cell = (
                (x / v.label_cell).floor() as i32,
                (y / (v.label_cell / 8.).max(15.)).floor() as i32,
            );
            if v.label_cell.is_finite() && !chosen && occupied.insert(cell) {
                label(x + 8., y + 4., n.label.as_ptr(), n.label.len());
            }
        }
        if let Some(&i) = v.selected.and_then(|id| v.ids.get(&id)) {
            let n = &v.scene.nodes[i];
            let (x, y) = v.screen(n);
            label(x + 8., y + 4., n.label.as_ptr(), n.label.len());
        }
    })
}
