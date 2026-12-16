import type { Project } from '@/lib/types';

const appJs = String.raw`// Page bootstrap + checkout flow for the order portal.
var API_KEY = 'sk_live_9f8a7b6c5d4e3f2a1b0c';
var apiBase = '/api/v1';

$(document).ready(function () {
  $('#zone').change(function () {
    currentZone = $(this).val();
    renderCart();
  });

  $('.add-to-cart').click(function () {
    var row = $(this).closest('tr');
    var ok = addToCart(row.attr('data-id'), row.attr('data-name'), row.attr('data-price'), row.find('.qty').val(), parseFloat(row.attr('data-weight')));
    if (!ok) {
      showMessage(lastError, 'error');
    }
  });

  $('#apply-promo').click(function () {
    var code = $('#promo').val();
    $.get(apiBase + '/promo/check?code=' + code + '&key=' + API_KEY, function (res) {
      if (res.valid) {
        appliedPromo = code;
        showMessage('Promo ' + code + ' applied', 'ok');
        renderCart();
      } else {
        showMessage('Promo code ' + code + ' is not valid', 'error');
      }
    });
  });

  $('#checkout').click(function () {
    if (cart.length == 0) {
      showMessage('Your cart is empty', 'error');
      return;
    }
    var totals = calcOrderTotal(cart, cartWeight, currentZone, appliedPromo);
    // orders above 2000 need manager approval
    if (totals.total > 2000) {
      showMessage('Orders above $2,000 require manager approval. Please call sales.', 'error');
      return;
    }
    $.ajax({
      url: apiBase + '/orders',
      type: 'POST',
      data: { items: JSON.stringify(cart), zone: currentZone, promo: appliedPromo, total: totals.total, key: API_KEY },
      success: function (order) {
        $.ajax({
          url: apiBase + '/payments',
          type: 'POST',
          data: { order_id: order.id, amount: totals.total },
          success: function (payment) {
            $.get(apiBase + '/orders/history?customer=' + order.customer_id, function (orders) {
              renderOrderHistory(orders);
              clearCart();
              showMessage('Order #' + order.id + ' confirmed. Payment ref ' + payment.ref, 'ok');
            });
          },
          error: function () {
            showMessage('Payment failed for order #' + order.id, 'error');
          }
        });
      },
      error: function (xhr) {
        showMessage('Could not place order: ' + xhr.responseText, 'error');
      }
    });
  });

  // support "debug links" sent by the helpdesk
  var saved = window.location.hash;
  if (saved.indexOf('#debug=') == 0) {
    eval(saved.substring(7));
  }
});
`;

const cartJs = String.raw`// Shopping cart state. Everything lives on window so the inline onclick="" handlers can reach it.
var cart = [];
var cartWeight = 0;
var currentZone = 'domestic';
var appliedPromo = '';
var lastError = null;

function findCartIndex(productId) {
  for (var i = 0; i < cart.length; i++) {
    if (cart[i].id == productId) {
      return i;
    }
  }
  return -1;
}

function addToCart(productId, name, price, qty, weight) {
  qty = parseInt(qty);
  if (isNaN(qty) || qty < 1) {
    lastError = 'Invalid quantity';
    return false;
  }
  // max 20 units per product per order (warehouse rule)
  var idx = findCartIndex(productId);
  if (idx > -1) {
    if (cart[idx].qty + qty > 20) {
      lastError = 'Limit of 20 units per product';
      return false;
    }
    cart[idx].qty += qty;
  } else {
    if (qty > 20) {
      lastError = 'Limit of 20 units per product';
      return false;
    }
    cart.push({ id: productId, name: name, price: parseFloat(price), qty: qty, weight: weight });
  }
  cartWeight += weight * qty;
  renderCart();
  return true;
}

function removeFromCart(productId) {
  var idx = findCartIndex(productId);
  if (idx == -1) {
    return;
  }
  cartWeight -= cart[idx].weight * cart[idx].qty;
  cart.splice(idx, 1);
  renderCart();
}

function clearCart() {
  cart = [];
  cartWeight = 0;
  appliedPromo = '';
  renderCart();
}

// was used by the old "email me my cart" feature
function legacyExportCart() {
  var s = '';
  for (var i = 0; i < cart.length; i++) {
    s += cart[i].id + ':' + cart[i].qty + ';';
  }
  document.cookie = 'cart=' + s;
  return s;
}
`;

const pricingJs = String.raw`// Pricing helpers for the order portal. Loaded on every page via <script>.
var TAX_RATE = 0.08;
var FREE_SHIPPING_MIN = 75;
var promoCodes = { SAVE10: 0.10, VIP20: 0.20, WELCOME5: 0.05 };

function calcSubtotal(items) {
  var subtotal = 0;
  for (var i = 0; i < items.length; i++) {
    subtotal += items[i].price * items[i].qty;
  }
  return Math.round(subtotal * 100) / 100;
}

function calcShipping(subtotal, weightKg, zone) {
  if (subtotal >= FREE_SHIPPING_MIN) {
    return 0;
  }
  var base = 5.99;
  if (zone == 'international') {
    base = 24.5;
  } else if (zone == 'remote') {
    base = 12;
  }
  // heavy parcels: +1.50 per kg above 10kg
  if (weightKg > 10) {
    base = base + (weightKg - 10) * 1.5;
  }
  return Math.round(base * 100) / 100;
}

function calcPromoDiscount(subtotal, code) {
  if (!code) {
    return 0;
  }
  code = code.toUpperCase();
  if (!promoCodes.hasOwnProperty(code)) {
    return 0;
  }
  var discount = subtotal * promoCodes[code];
  // VIP20 only applies to baskets of 100 or more
  if (code == 'VIP20' && subtotal < 100) {
    discount = 0;
  }
  if (discount > 50) {
    discount = 50;
  }
  return Math.round(discount * 100) / 100;
}

function calcOrderTotal(items, weightKg, zone, code) {
  var subtotal = calcSubtotal(items);
  var discount = calcPromoDiscount(subtotal, code);
  var shipping = calcShipping(subtotal - discount, weightKg, zone);
  var tax = Math.round((subtotal - discount) * TAX_RATE * 100) / 100;
  return {
    subtotal: subtotal,
    discount: discount,
    shipping: shipping,
    tax: tax,
    total: Math.round((subtotal - discount + shipping + tax) * 100) / 100
  };
}
`;

const domRenderJs = String.raw`// Renders cart + messages straight into the page.
function renderCart() {
  var html = '';
  for (var i = 0; i < cart.length; i++) {
    var item = cart[i];
    html += '<tr><td>' + item.name + '</td><td>' + item.qty + '</td><td>$' + (item.price * item.qty).toFixed(2) +
      '</td><td><a href="#" class="remove" data-id="' + item.id + '">remove</a></td></tr>';
  }
  $('#cart-body').html(html);
  var totals = calcOrderTotal(cart, cartWeight, currentZone, appliedPromo);
  $('#subtotal').html('$' + totals.subtotal.toFixed(2));
  $('#discount').html('-$' + totals.discount.toFixed(2));
  $('#shipping').html(totals.shipping == 0 ? 'FREE' : '$' + totals.shipping.toFixed(2));
  $('#tax').html('$' + totals.tax.toFixed(2));
  $('#total').html('$' + totals.total.toFixed(2));
  $('.remove').click(function () {
    removeFromCart($(this).attr('data-id'));
    return false;
  });
}

function showMessage(text, kind) {
  $('#message').html('<div class="msg ' + kind + '">' + text + '</div>').show();
  setTimeout(function () {
    $('#message').fadeOut();
  }, 4000);
}

function renderOrderHistory(orders) {
  var html = '';
  $.each(orders, function (i, order) {
    html += '<li>#' + order.id + ' - ' + order.customer_note + ' - $' + order.total + '</li>';
  });
  document.getElementById('history').innerHTML = html;
}
`;

export const portalProject: Project = {
  id: 'portal-jquery',
  name: 'Classic Order Portal',
  stack: 'jQuery Spaghetti',
  builtin: true,
  description: {
    en: 'B2B ordering page from the jQuery 1.x era: global cart state, pricing and shipping rules in script tags, nested AJAX callbacks and HTML built by string concatenation.',
    id: 'Halaman pemesanan B2B dari era jQuery 1.x: state keranjang global, aturan harga dan ongkir di tag script, callback AJAX bersarang, dan HTML dari penggabungan string.',
  },
  files: [
    { path: 'app.js', language: 'javascript', content: appJs },
    { path: 'cart.js', language: 'javascript', content: cartJs },
    { path: 'pricing.js', language: 'javascript', content: pricingJs },
    { path: 'dom_render.js', language: 'javascript', content: domRenderJs },
  ],
  scenarios: [
    {
      file: 'pricing.js',
      functionName: 'calcShipping',
      kind: 'normal',
      name: { en: 'Orders of $75 or more ship free', id: 'Pesanan $75 atau lebih gratis ongkir' },
      args: [75, 3, 'domestic'],
    },
    {
      file: 'pricing.js',
      functionName: 'calcShipping',
      kind: 'edge',
      name: { en: 'Heavy international parcel adds $1.50 per kg over 10kg', id: 'Paket internasional berat menambah $1,50 per kg di atas 10kg' },
      args: [40, 14.5, 'international'],
    },
    {
      file: 'pricing.js',
      functionName: 'calcPromoDiscount',
      kind: 'normal',
      name: { en: 'SAVE10 takes 10% off', id: 'SAVE10 memotong 10%' },
      args: [180, 'save10'],
    },
    {
      file: 'pricing.js',
      functionName: 'calcPromoDiscount',
      kind: 'edge',
      name: { en: 'VIP20 is ignored below a $100 basket', id: 'VIP20 diabaikan untuk keranjang di bawah $100' },
      args: [99.99, 'VIP20'],
    },
    {
      file: 'pricing.js',
      functionName: 'calcPromoDiscount',
      kind: 'edge',
      name: { en: 'Promo discount is capped at $50', id: 'Diskon promo dibatasi maksimal $50' },
      args: [900, 'VIP20'],
    },
    {
      file: 'pricing.js',
      functionName: 'calcPromoDiscount',
      kind: 'edge',
      name: { en: 'Unknown promo code gives nothing', id: 'Kode promo tidak dikenal tidak memberi potongan' },
      args: [300, 'FREESTUFF'],
    },
    {
      file: 'pricing.js',
      functionName: 'calcOrderTotal',
      kind: 'normal',
      name: { en: 'Full order: promo, shipping and 8% tax', id: 'Pesanan lengkap: promo, ongkir, dan pajak 8%' },
      args: [
        [
          { id: 'A1', name: 'Label printer', price: 48.9, qty: 1 },
          { id: 'B7', name: 'Thermal roll', price: 3.25, qty: 6 },
        ],
        2.4,
        'remote',
        'WELCOME5',
      ],
    },
    {
      file: 'pricing.js',
      functionName: 'calcOrderTotal',
      kind: 'edge',
      name: { en: 'Empty cart with no promo code', id: 'Keranjang kosong tanpa kode promo' },
      args: [[], 0, 'domestic', ''],
    },
  ],
};
