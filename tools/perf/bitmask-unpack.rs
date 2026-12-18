// Comparison kernel for tools/perf/bitmask-unpack.ts; not shipped. Same output as unpackBitmask with byte-aligned rows.
#![no_std]
#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! { core::arch::wasm32::unreachable() }

/// Grow memory to `bytes` and return 0 (the buffers start at address 0 of a fresh instance).
#[no_mangle]
pub extern "C" fn reserve(bytes: usize) -> u32 {
    let have = core::arch::wasm32::memory_size(0) * 65536;
    if bytes > have { core::arch::wasm32::memory_grow(0, (bytes - have + 65535) / 65536); }
    0
}

#[no_mangle]
pub unsafe extern "C" fn unpack(src: *const u8, out: *mut u8, width: usize, height: usize, flip: u32, on: u8, off: u8) {
    let row_bytes = width / 8;
    let mut table = [0u64; 256];
    for b in 0..256usize {
        let mut w = 0u64;
        for bit in 0..8 { if b & (128 >> bit) != 0 { w |= (on as u64) << (8 * bit) } else { w |= (off as u64) << (8 * bit) } }
        table[b] = w;
    }
    for y in 0..height {
        let row = if flip != 0 { height - 1 - y } else { y };
        let s = src.add(y * row_bytes);
        let o = out.add(row * width) as *mut u64;
        for i in 0..row_bytes { o.add(i).write_unaligned(table[*s.add(i) as usize]); }
    }
}
