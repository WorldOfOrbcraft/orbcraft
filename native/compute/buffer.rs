use std::cell::RefCell;

thread_local! { static DATA: RefCell<(Vec<f64>,Vec<f64>)> = RefCell::default(); }

#[no_mangle]
pub extern "C" fn prepare(n: usize) -> *mut f64 {
    DATA.with_borrow_mut(|(input, _)| {
        input.resize(n, 0.);
        input.as_mut_ptr()
    })
}
#[no_mangle]
pub extern "C" fn run(op: u32) -> *const f64 {
    DATA.with_borrow_mut(|(input, output)| {
        output.clear();
        super::compute(op, input, output);
        output.as_ptr()
    })
}
#[no_mangle]
pub extern "C" fn length() -> usize {
    DATA.with_borrow(|(_, out)| out.len())
}
