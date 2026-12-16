import type { Project } from '@/lib/types';

const indexPhp = String.raw`<?php
// POS Cashier - login + product search screen.
require_once 'db.php';
require_once 'receipt.php';
session_start();

if (isset($_GET['logout'])) {
    session_destroy();
    header("Location: index.php");
    exit;
}

$error = '';
if (isset($_POST['username'])) {
    $username = $_POST['username'];
    $password = md5($_POST['password']);
    $rows = db_fetch_all("SELECT id, name, role FROM cashiers WHERE username = '$username' AND password = '$password'");
    if (count($rows) == 1) {
        $_SESSION['cashier_id'] = $rows[0]['id'];
        $_SESSION['cashier_name'] = $rows[0]['name'];
    } else {
        $error = 'Invalid login';
    }
}

$search = isset($_GET['q']) ? $_GET['q'] : '';
$products = db_fetch_all("SELECT sku, name, price, stock FROM products WHERE name LIKE '%" . $search . "%' ORDER BY name LIMIT 50");
?>
<html>
<head><title>POS Cashier</title></head>
<body>
<?php if ($error != ''): ?>
  <p class="error"><?= $error ?></p>
<?php endif; ?>
<?php if (!isset($_SESSION['cashier_id'])): ?>
  <form method="post" action="index.php">
    <input name="username"> <input name="password" type="password">
    <button>Login</button>
  </form>
<?php else: ?>
  <p>Cashier: <?= $_SESSION['cashier_name'] ?> | <a href="index.php?logout=1">Logout</a></p>
  <form method="get"><input name="q" value="<?= $search ?>"> <button>Search</button></form>
  <form method="post" action="checkout.php">
    <input name="card_no" placeholder="Member card">
    <table>
<?php foreach ($products as $p): ?>
      <tr>
        <td><?= $p['name'] ?></td>
        <td><?= format_money($p['price']) ?></td>
        <td><input type="hidden" name="sku[]" value="<?= $p['sku'] ?>"><input name="qty[]" value="0" size="3"></td>
      </tr>
<?php endforeach; ?>
    </table>
    <button>Checkout</button>
  </form>
<?php endif; ?>
</body>
</html>
`;

const dbPhp = String.raw`<?php
// Database bootstrap for the cashier terminals.
// NOTE: credentials were copied from the old server in 2009.
$db_host = "10.0.4.12";
$db_user = "pos_admin";
$db_pass = "Kasir#2009!";
$db_name = "store_pos";

$conn = mysql_connect($db_host, $db_user, $db_pass) or die("DB connection failed: " . mysql_error());
mysql_select_db($db_name, $conn);

function db_query($sql) {
    global $conn;
    $result = mysql_query($sql, $conn);
    if (!$result) {
        die("Query failed: " . mysql_error() . " -- " . $sql);
    }
    return $result;
}

function db_fetch_all($sql) {
    $rows = array();
    $result = db_query($sql);
    while ($row = mysql_fetch_assoc($result)) {
        $rows[] = $row;
    }
    return $rows;
}

function find_product($sku) {
    $rows = db_fetch_all("SELECT id, sku, name, price, stock FROM products WHERE sku = '" . $sku . "'");
    if (count($rows) == 0) {
        return null;
    }
    return $rows[0];
}

function find_member($card_no) {
    $rows = db_fetch_all("SELECT id, name, tier, points FROM members WHERE card_no = '$card_no'");
    if (count($rows) == 0) {
        return null;
    }
    return $rows[0];
}
`;

const checkoutPhp = String.raw`<?php
// Checkout: builds the basket from the posted form, prices it, writes the order.
require_once 'db.php';
require_once 'discount_rules.php';
require_once 'receipt.php';

session_start();
$cashier_id = $_SESSION['cashier_id'];
$card_no = $_POST['card_no'];
$skus = $_POST['sku'];
$qtys = $_POST['qty'];

$items = array();
for ($i = 0; $i < count($skus); $i++) {
    $product = find_product($skus[$i]);
    if ($product == null) {
        echo "<p class='error'>Unknown SKU: " . $skus[$i] . "</p>";
        continue;
    }
    $qty = intval($qtys[$i]);
    if ($qty <= 0) {
        continue;
    }
    if ($qty > $product['stock']) {
        echo "<p class='error'>Not enough stock for " . $product['name'] . "</p>";
        continue;
    }
    $items[] = array('id' => $product['id'], 'name' => $product['name'], 'price' => $product['price'], 'qty' => $qty);
}

$tier = 'none';
$member = find_member($card_no);
if ($member != null) {
    $tier = $member['tier'];
}

$totals = calculate_totals($items, $tier);

$sql = "INSERT INTO orders (cashier_id, member_card, subtotal, discount, tax, total) VALUES ("
    . $cashier_id . ", '" . $card_no . "', " . $totals['subtotal'] . ", " . $totals['discount'] . ", "
    . $totals['tax'] . ", " . $totals['total'] . ")";
db_query($sql);
$order_id = mysql_insert_id();

foreach ($items as $item) {
    db_query("INSERT INTO order_items (order_id, product_id, qty, price) VALUES ($order_id, {$item['id']}, {$item['qty']}, {$item['price']})");
    db_query("UPDATE products SET stock = stock - " . $item['qty'] . " WHERE id = " . $item['id']);
}

if ($member != null) {
    db_query("UPDATE members SET points = points + " . $totals['points'] . " WHERE card_no = '" . $card_no . "'");
}

print_receipt($order_id, $items, $totals, $member);
`;

const discountRulesPhp = String.raw`<?php
// Pricing rules. DO NOT TOUCH without asking Pak Budi (finance).
define('TAX_RATE', 0.10);
define('GOLD_DISCOUNT', 0.15);
define('SILVER_DISCOUNT', 0.05);
define('GOLD_MIN_SPEND', 500);
define('BULK_QTY_THRESHOLD', 10);
define('BULK_DISCOUNT', 0.08);

function line_total($price, $qty) {
    $total = $price * $qty;
    // bulk buyers get 8% off that line
    if ($qty >= BULK_QTY_THRESHOLD) {
        $total = $total - ($total * BULK_DISCOUNT);
    }
    return round($total, 2);
}

function cart_subtotal($items) {
    $subtotal = 0;
    foreach ($items as $item) {
        $subtotal += line_total($item['price'], $item['qty']);
    }
    return round($subtotal, 2);
}

function member_discount($tier, $subtotal) {
    $discount = 0;
    if ($tier == 'gold' && $subtotal > GOLD_MIN_SPEND) {
        $discount = $subtotal * GOLD_DISCOUNT;
    } elseif ($tier == 'gold') {
        $discount = $subtotal * SILVER_DISCOUNT;
    } elseif ($tier == 'silver' && $subtotal >= 200) {
        $discount = $subtotal * SILVER_DISCOUNT;
    }
    // promo cap agreed with finance, March 2011
    if ($discount > 250) {
        $discount = 250;
    }
    return round($discount, 2);
}

function calculate_tax($amount) {
    if ($amount <= 0) {
        return 0;
    }
    return round($amount * TAX_RATE, 2);
}

function calculate_totals($items, $tier) {
    $subtotal = cart_subtotal($items);
    $discount = member_discount($tier, $subtotal);
    $taxable = $subtotal - $discount;
    $tax = calculate_tax($taxable);
    $total = $taxable + $tax;
    return array(
        'subtotal' => $subtotal,
        'discount' => $discount,
        'tax' => $tax,
        'total' => round($total, 2),
        'points' => intval($total / 10)
    );
}

// old seasonal promo, replaced in 2012 but never removed
function apply_ramadan_promo($subtotal) {
    if ($subtotal > 1000) {
        return $subtotal * 0.9;
    }
    return $subtotal;
}
`;

const receiptPhp = String.raw`<?php
// Receipt printing. Output goes straight to the thermal printer page.
function format_money($amount) {
    return '$' . number_format($amount, 2);
}

function print_receipt($order_id, $items, $totals, $member) {
?>
<div class="receipt">
  <h2>Toko Maju Jaya</h2>
  <p>Order #<?= $order_id ?></p>
  <table>
<?php foreach ($items as $item): ?>
    <tr>
      <td><?= $item['name'] ?></td>
      <td><?= $item['qty'] ?> x <?= format_money($item['price']) ?></td>
    </tr>
<?php endforeach; ?>
  </table>
  <p>Subtotal: <?= format_money($totals['subtotal']) ?></p>
<?php if ($totals['discount'] > 0): ?>
  <p class="discount">Member discount: -<?= format_money($totals['discount']) ?></p>
<?php endif; ?>
  <p>Tax (10%): <?= format_money($totals['tax']) ?></p>
  <p class="total">TOTAL: <?= format_money($totals['total']) ?></p>
<?php
    if ($member != null) {
        echo "<p>Thank you, " . $member['name'] . "! Points earned: " . $totals['points'] . "</p>";
    }
?>
</div>
<?php
}
`;

export const posProject: Project = {
  id: 'pos-php5',
  name: 'POS Cashier System',
  stack: 'PHP 5 Procedural',
  builtin: true,
  description: {
    en: 'Point-of-sale terminal for a retail chain: login, product search, checkout, member discounts and receipts. Written around 2009 with the mysql_* extension.',
    id: 'Terminal kasir untuk jaringan ritel: login, pencarian produk, checkout, diskon member, dan struk. Ditulis sekitar 2009 dengan ekstensi mysql_*.',
  },
  files: [
    { path: 'index.php', language: 'php', content: indexPhp },
    { path: 'db.php', language: 'php', content: dbPhp },
    { path: 'checkout.php', language: 'php', content: checkoutPhp },
    { path: 'discount_rules.php', language: 'php', content: discountRulesPhp },
    { path: 'receipt.php', language: 'php', content: receiptPhp },
  ],
  scenarios: [
    {
      file: 'discount_rules.php',
      functionName: 'member_discount',
      kind: 'normal',
      name: { en: 'Gold member spending $600 gets 15% off', id: 'Member Gold belanja $600 mendapat diskon 15%' },
      args: ['gold', 600],
    },
    {
      file: 'discount_rules.php',
      functionName: 'member_discount',
      kind: 'edge',
      name: { en: 'Gold member at exactly $500 only gets 5%', id: 'Member Gold tepat $500 hanya mendapat 5%' },
      args: ['gold', 500],
    },
    {
      file: 'discount_rules.php',
      functionName: 'member_discount',
      kind: 'edge',
      name: { en: 'Discount is capped at $250', id: 'Diskon dibatasi maksimal $250' },
      args: ['gold', 4000],
    },
    {
      file: 'discount_rules.php',
      functionName: 'member_discount',
      kind: 'normal',
      name: { en: 'Non-member gets no discount', id: 'Non-member tidak mendapat diskon' },
      args: ['none', 900],
    },
    {
      file: 'discount_rules.php',
      functionName: 'line_total',
      kind: 'edge',
      name: { en: 'Bulk discount starts at exactly 10 units', id: 'Diskon grosir mulai tepat di 10 unit' },
      args: [19.99, 10],
    },
    {
      file: 'discount_rules.php',
      functionName: 'calculate_tax',
      kind: 'edge',
      name: { en: 'No tax on a zero or negative amount', id: 'Tidak ada pajak untuk jumlah nol atau negatif' },
      args: [-25],
    },
    {
      file: 'discount_rules.php',
      functionName: 'calculate_totals',
      kind: 'normal',
      name: { en: 'Gold basket: discount, 10% tax and loyalty points', id: 'Keranjang Gold: diskon, pajak 10%, dan poin loyalitas' },
      args: [
        [
          { id: 1, name: 'Rice 5kg', price: 62.5, qty: 4 },
          { id: 2, name: 'Cooking oil 2L', price: 31.9, qty: 12 },
        ],
        'gold',
      ],
    },
    {
      file: 'discount_rules.php',
      functionName: 'calculate_totals',
      kind: 'edge',
      name: { en: 'Empty basket totals to zero', id: 'Keranjang kosong bernilai nol' },
      args: [[], 'silver'],
    },
    {
      file: 'receipt.php',
      functionName: 'format_money',
      kind: 'normal',
      name: { en: 'Money is formatted with thousands separators', id: 'Uang diformat dengan pemisah ribuan' },
      args: [1234567.891],
    },
  ],
};
