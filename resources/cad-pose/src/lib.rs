use cad_pose::{
    AlignerWorkspace, EdgeConfig, EdgeModel, PinholeIntrinsics, Pose6D, refine_edge_icp,
};
use nalgebra::{Quaternion, UnitQuaternion, Vector3};
use std::cell::RefCell;

#[derive(Default)]
struct Tracker {
    vertices: Vec<[f32; 3]>,
    triangles: Vec<[u32; 3]>,
    model: Option<EdgeModel>,
    image: Vec<u8>,
    workspace: Option<AlignerWorkspace>,
    size: (usize, usize),
    result: [f32; 9],
}
thread_local! { static TRACKER: RefCell<Tracker> = RefCell::default(); }

#[unsafe(no_mangle)]
pub extern "C" fn vertices(count: usize) -> *mut [f32; 3] {
    TRACKER.with_borrow_mut(|t| {
        t.vertices.resize(count, [0.; 3]);
        t.vertices.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn triangles(count: usize) -> *mut [u32; 3] {
    TRACKER.with_borrow_mut(|t| {
        t.triangles.resize(count, [0; 3]);
        t.triangles.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn prepare() {
    TRACKER.with_borrow_mut(|t| {
        let config = EdgeConfig {
            sample_spacing: 0.0008,
            max_points: 4000,
            ..Default::default()
        };
        t.model = Some(EdgeModel::from_triangles(&t.vertices, &t.triangles, config));
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn image(width: usize, height: usize) -> *mut u8 {
    TRACKER.with_borrow_mut(|t| {
        if t.size != (width, height) {
            t.image.resize(width * height, 0);
            t.workspace = Some(AlignerWorkspace::new(width, height));
            t.size = (width, height);
        }
        t.image.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn result() -> *const f32 {
    TRACKER.with_borrow(|t| t.result.as_ptr())
}

#[unsafe(no_mangle)]
pub extern "C" fn refine(
    f: f32,
    cx: f32,
    cy: f32,
    x: f32,
    y: f32,
    z: f32,
    w: f32,
    i: f32,
    j: f32,
    k: f32,
) -> i32 {
    TRACKER.with_borrow_mut(|t| {
        let (width, height) = t.size;
        let camera = PinholeIntrinsics::new(f, f, cx, cy, width as u32, height as u32);
        let pose = Pose6D::from_parts(
            UnitQuaternion::new_normalize(Quaternion::new(w, i, j, k)),
            Vector3::new(x, y, z),
        );
        let (Some(model), Some(ws)) = (&t.model, &mut t.workspace) else {
            return -1;
        };
        let Ok(r) = refine_edge_icp(model, &t.image, width, height, &camera, pose, ws) else {
            return -1;
        };
        let v = r.pose.translation;
        let q = r.pose.rotation;
        t.result = [
            v.x,
            v.y,
            v.z,
            q.w,
            q.i,
            q.j,
            q.k,
            r.mean_residual_px,
            r.inlier_ratio,
        ];
        r.converged as i32
    })
}
