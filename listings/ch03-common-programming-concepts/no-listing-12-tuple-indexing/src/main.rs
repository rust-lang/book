fn main() {
    let x: (i32, f64, u8) = (500, 6.4, 1);

    let five_hundred = x.0;
    println!("{five_hundred}");

    let six_point_four = x.1;
    println!("{six_point_four}");

    let one = x.2;
    println!("{one}")
}
