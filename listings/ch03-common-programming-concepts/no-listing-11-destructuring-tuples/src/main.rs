fn main() {
    let tup = (500, 6.4, 1);

    let (_x, y, _z) = tup; // _x, _z unused variables

    println!("The value of y is: {y}");
}
