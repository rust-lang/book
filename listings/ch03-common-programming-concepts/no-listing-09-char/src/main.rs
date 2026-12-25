fn main() {
    let c = 'z';
    println!("c = {c}");

    let z: char = 'ℤ'; // with explicit type annotation (\u{2124})
    println!("z = {z}");

    let heart_eyed_cat = '😻'; //(\u{1F63B})
    println!("Heart Eyed Cat = {heart_eyed_cat}")
}
