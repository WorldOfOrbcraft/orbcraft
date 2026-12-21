use m1_rust::PeriodicM1;
use std::ffi::OsString;
use std::fs::File;
use std::io::{BufReader, BufWriter, Read, Write};
use std::str::FromStr;

fn parse<T: FromStr>(arg: &OsString, name: &str) -> Result<T, String> {
    arg.to_str()
        .and_then(|s| s.parse().ok())
        .ok_or_else(|| format!("invalid {name}: {arg:?}"))
}

fn run() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    let [input, output, nx, ny, nz, dx, dy, dz, dt, steps] = args.as_slice() else {
        return Err("usage: m1-rust input.bin output.bin nx ny nz dx dy dz dt steps".into());
    };
    let solver = PeriodicM1::new(
        [parse(nx, "nx")?, parse(ny, "ny")?, parse(nz, "nz")?],
        [parse(dx, "dx")?, parse(dy, "dy")?, parse(dz, "dz")?],
        parse(dt, "dt")?,
    )?;
    let steps = parse(steps, "steps")?;
    let count = solver.value_count();
    let file = File::open(input)?;
    if file.metadata()?.len() != (count * 8) as u64 {
        return Err(format!("input must contain exactly {} bytes", count * 8).into());
    }
    let mut reader = BufReader::new(file);
    let mut moments = Vec::with_capacity(count);
    let mut bytes = [0; 8];
    for _ in 0..count {
        reader.read_exact(&mut bytes)?;
        moments.push(f64::from_le_bytes(bytes));
    }
    if reader.read(&mut bytes)? != 0 {
        return Err("unexpected trailing input".into());
    }
    drop(reader);
    solver.advance(&mut moments, steps)?;
    let mut writer = BufWriter::new(File::create(output)?);
    for value in moments {
        writer.write_all(&value.to_le_bytes())?;
    }
    writer.flush()?;
    Ok(())
}

fn main() -> std::process::ExitCode {
    match run() {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("m1-rust: {error}");
            std::process::ExitCode::FAILURE
        }
    }
}
