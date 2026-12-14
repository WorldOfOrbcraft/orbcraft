fn main() {
    napi_build::setup();
    for arch in ["75", "86", "89", "120"] {
        println!("cargo:rerun-if-changed=ptx/production.compute_{arch}.ptx");
    }
}
