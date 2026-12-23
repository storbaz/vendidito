/* Vendidito — cuentas para revendedores. Todo se guarda en este navegador. */
(() => {
  const KEY = "vlLedger";

  // Comisiones de EE. UU. (diciembre de 2026). Son una propuesta que el usuario puede cambiar.
  const USD_FEES = {
    eBay: (p) => p * 0.136 + (p <= 10 ? 0.3 : 0.4),
    Poshmark: (p) => (p < 15 ? 2.95 : p * 0.2),
    Mercari: (p) => p * 0.1,
    Depop: (p) => p * 0.033 + 0.45
  };

  const cents = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
  const amount = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? cents(n) : 0;
  };
  const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || "") && !Number.isNaN(Date.parse(v));

  function suggestFee(platform, price, currency) {
    if (platform === "Vinted") return 0;
    const rule = currency === "USD" && price > 0 ? USD_FEES[platform] : null;
    return rule ? cents(rule(price)) : null;
  }

  function cleanItem(raw) {
    const name = String(raw?.name || "").trim().slice(0, 120);
    if (!name || !isDate(raw.bought)) return null;
    const sold = isDate(raw.sold) && raw.sold >= raw.bought ? raw.sold : "";
    return {
      id: String(raw.id || "").slice(0, 60) || newId(),
      name,
      platform: String(raw.platform || "").trim().slice(0, 40),
      bought: raw.bought,
      cost: amount(raw.cost),
      sold,
      price: sold ? amount(raw.price) : 0,
      fees: sold ? amount(raw.fees) : 0,
      shipping: sold ? amount(raw.shipping) : 0
    };
  }

  function newId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  const profit = (i) => cents(i.price - i.fees - i.shipping - i.cost);
  const daysToSell = (i) => Math.round((Date.parse(i.sold) - Date.parse(i.bought)) / 86400000);

  function summarize(items, year) {
    const sold = items.filter((i) => i.sold && (!year || i.sold.startsWith(year)));
    const stock = items.filter((i) => !i.sold);
    const sum = (list, fn) => cents(list.reduce((t, i) => t + fn(i), 0));
    const revenue = sum(sold, (i) => i.price);
    const cost = sum(sold, (i) => i.cost);
    const net = sum(sold, profit);
    const group = (keyOf) => {
      const map = new Map();
      for (const i of sold) {
        const key = keyOf(i);
        const g = map.get(key) || { key, count: 0, revenue: 0, net: 0 };
        g.count += 1;
        g.revenue = cents(g.revenue + i.price);
        g.net = cents(g.net + profit(i));
        map.set(key, g);
      }
      return [...map.values()];
    };
    return {
      soldCount: sold.length,
      stockCount: stock.length,
      stockCost: sum(stock, (i) => i.cost),
      revenue,
      net,
      margin: revenue > 0 ? net / revenue : null,
      roi: cost > 0 ? net / cost : null,
      days: sold.length ? Math.round(sold.reduce((t, i) => t + daysToSell(i), 0) / sold.length) : null,
      byPlatform: group((i) => i.platform).sort((a, b) => b.revenue - a.revenue),
      byMonth: group((i) => i.sold.slice(0, 7)).sort((a, b) => (a.key < b.key ? 1 : -1))
    };
  }

  function toCsv(items, headers, commaDecimal) {
    const sep = commaDecimal ? ";" : ",";
    const num = (n) => (commaDecimal ? String(n).replace(".", ",") : String(n));
    const text = (s) => {
      // Una celda que empieza por estos signos se ejecutaría como fórmula en Excel.
      const safe = /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
      return '"' + safe.replace(/"/g, '""') + '"';
    };
    const rows = items.map((i) => [
      text(i.name), text(i.platform), i.bought, num(i.cost), i.sold,
      ...(i.sold ? [num(i.price), num(i.fees), num(i.shipping), num(profit(i)), daysToSell(i)] : ["", "", "", "", ""])
    ].join(sep));
    return "\uFEFF" + [headers.map(text).join(sep), ...rows].join("\r\n") + "\r\n";
  }

  globalThis.VLLedger = { suggestFee, cleanItem, profit, summarize, toCsv };
  if (typeof document === "undefined" || !document.getElementById("ledger")) return;

  const T = JSON.parse(document.getElementById("ledger-i18n").textContent);
  const $ = (id) => document.getElementById(id);
  const locale = (navigator.language || "").toLowerCase().startsWith(T.lang) ? navigator.language : T.locale;
  const today = () => {
    const d = new Date();
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  };

  const REGION_CURRENCY = {
    ES: "EUR", FR: "EUR", DE: "EUR", IT: "EUR", IE: "EUR", NL: "EUR", PT: "EUR", US: "USD", GB: "GBP", MX: "MXN",
    AR: "ARS", CO: "COP", CL: "CLP", PE: "PEN", UY: "UYU", BO: "BOB", PY: "PYG", CR: "CRC", DO: "DOP", GT: "GTQ",
    HN: "HNL", NI: "NIO", VE: "VES", EC: "USD", SV: "USD", PA: "USD", PR: "USD", CA: "CAD", AU: "AUD"
  };

  let state = { currency: REGION_CURRENCY[locale.split("-").pop().toUpperCase()] || T.currency, items: [] };
  let editing = null;
  let feeTouched = false;
  let readable = true;

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      state = { currency: saved.currency || state.currency, items: saved.items.map(cleanItem).filter(Boolean) };
    } catch {
      readable = false;
      notify(T.msg.unreadable, true);
    }
  }

  function save() {
    try {
      if (!readable) throw new Error("unreadable");
      localStorage.setItem(KEY, JSON.stringify({ v: 1, ...state }));
      return true;
    } catch {
      notify(readable ? T.msg.noSave : T.msg.unreadable, true);
      return false;
    }
  }

  function notify(text, isError = false) {
    $("ledger-msg").textContent = text;
    $("ledger-msg").classList.toggle("is-error", isError);
  }

  const money = (n) => new Intl.NumberFormat(locale, { style: "currency", currency: state.currency }).format(n);
  const percent = (n) => (n === null ? "—" : new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(n));
  const dateText = (v) => new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(v));
  const monthText = (v) => new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(v + "-01"));

  function row(cells) {
    const tr = document.createElement("tr");
    for (const c of cells) {
      const td = document.createElement("td");
      if (c instanceof Node) td.append(c);
      else if (typeof c === "object") {
        td.textContent = c.text;
        td.className = c.cls;
      } else td.textContent = c;
      tr.append(td);
    }
    return tr;
  }

  const signed = (n) => ({ text: money(n), cls: n < 0 ? "num is-loss" : "num is-gain" });
  const number = (text) => ({ text: String(text), cls: "num" });

  function actions(item) {
    const box = document.createElement("div");
    box.className = "ledger-actions";
    for (const [label, fn] of [[item.sold ? T.edit : T.sell, () => openForm(item)], [T.remove, () => removeItem(item)]]) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.setAttribute("aria-label", `${label}: ${item.name}`);
      b.addEventListener("click", fn);
      box.append(b);
    }
    return box;
  }

  function render() {
    const years = [...new Set(state.items.filter((i) => i.sold).map((i) => i.sold.slice(0, 4)))].sort().reverse();
    const chosen = years.includes($("ledger-year").value) ? $("ledger-year").value : "";
    $("ledger-year").replaceChildren(new Option(T.allYears, ""), ...years.map((y) => new Option(y, y)));
    $("ledger-year").value = chosen;
    $("ledger-currency").value = state.currency;

    const s = summarize(state.items, chosen);
    $("k-net").textContent = money(s.net);
    $("k-net").className = s.net < 0 ? "is-loss" : "";
    $("k-revenue").textContent = money(s.revenue);
    $("k-sold").textContent = T.soldCount.replace("{n}", s.soldCount);
    $("k-margin").textContent = percent(s.margin);
    $("k-roi").textContent = percent(s.roi);
    $("k-stock").textContent = money(s.stockCost);
    $("k-stock-count").textContent = T.stockCount.replace("{n}", s.stockCount);
    $("k-days").textContent = s.days === null ? "—" : s.days;

    const filter = $("ledger-filter").value;
    const list = state.items
      .filter((i) => (filter === "stock" ? !i.sold : filter === "sold" ? i.sold : true))
      .filter((i) => !chosen || !i.sold || i.sold.startsWith(chosen))
      .sort((a, b) => ((b.sold || b.bought) < (a.sold || a.bought) ? -1 : 1));
    $("ledger-rows").replaceChildren(...list.map((i) => row([
      i.name,
      i.platform || "—",
      dateText(i.bought),
      number(money(i.cost)),
      i.sold ? dateText(i.sold) : T.inStock,
      number(i.sold ? money(i.price) : "—"),
      i.sold ? signed(profit(i)) : number("—"),
      actions(i)
    ])));
    $("ledger-empty").hidden = list.length > 0;
    $("ledger-empty").textContent = state.items.length ? T.noMatches : T.empty;
    $("ledger-table").hidden = list.length === 0;

    const groupRows = (groups, label) => groups.map((g) => row([label(g.key), number(g.count), number(money(g.revenue)), signed(g.net)]));
    $("ledger-platforms").replaceChildren(...groupRows(s.byPlatform, (k) => k || T.noPlatform));
    $("ledger-months").replaceChildren(...groupRows(s.byMonth, monthText));
    $("ledger-breakdown").hidden = s.soldCount === 0;
    $("ledger-tax").hidden = state.currency !== "EUR" || s.soldCount === 0;
    $("ledger-csv").disabled = $("ledger-backup").disabled = state.items.length === 0;
  }

  function openForm(item) {
    editing = item || null;
    feeTouched = !!item?.sold;
    const f = $("ledger-form");
    f.reset();
    $("ledger-form-title").textContent = item ? T.editTitle : T.addTitle;
    f.name.value = item?.name || "";
    f.platform.value = item?.platform || "";
    f.bought.value = item?.bought || today();
    f.cost.value = item ? item.cost : "";
    f.sold.value = item?.sold || "";
    f.price.value = item?.sold ? item.price : "";
    f.fees.value = item?.sold ? item.fees : "";
    f.shipping.value = item?.sold ? item.shipping : "";
    $("ledger-form-error").textContent = "";
    $("ledger-dialog").showModal();
    (item && !item.sold ? f.price : f.name).focus();
  }

  function proposeFee() {
    const f = $("ledger-form");
    if (f.price.value && !f.sold.value) f.sold.value = today() < f.bought.value ? f.bought.value : today();
    if (feeTouched) return;
    const fee = f.price.value ? suggestFee(f.platform.value.trim(), Number(f.price.value), state.currency) : null;
    f.fees.value = fee === null ? "" : fee;
  }

  function submitForm(event) {
    event.preventDefault();
    const f = $("ledger-form");
    const fail = (text, field) => {
      $("ledger-form-error").textContent = text;
      field.focus();
    };
    if (!f.name.value.trim()) return fail(T.err.name, f.name);
    if (!isDate(f.bought.value)) return fail(T.err.bought, f.bought);
    for (const field of [f.cost, f.price, f.fees, f.shipping]) {
      if (!field.validity.valid) return fail(T.err.amount, field);
    }
    if (f.cost.value === "") return fail(T.err.cost, f.cost);
    if (f.sold.value && f.price.value === "") return fail(T.err.price, f.price);
    if (!f.sold.value && (f.price.value !== "" || f.fees.value !== "" || f.shipping.value !== "")) return fail(T.err.sold, f.sold);
    if (f.sold.value && f.sold.value < f.bought.value) return fail(T.err.order, f.sold);

    const item = cleanItem({
      id: editing?.id, name: f.name.value, platform: f.platform.value, bought: f.bought.value, cost: f.cost.value,
      sold: f.sold.value, price: f.price.value, fees: f.fees.value, shipping: f.shipping.value
    });
    const before = state.items;
    state.items = editing ? before.map((i) => (i.id === editing.id ? item : i)) : [...before, item];
    if (!save()) {
      state.items = before;
      $("ledger-form-error").textContent = $("ledger-msg").textContent;
      return;
    }
    $("ledger-dialog").close();
    notify(T.msg.saved);
    render();
  }

  function removeItem(item) {
    if (!confirm(T.confirmRemove.replace("{name}", item.name))) return;
    const before = state.items;
    state.items = before.filter((i) => i.id !== item.id);
    if (!save()) state.items = before;
    else notify(T.msg.removed);
    render();
  }

  function download(name, content, type) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([content], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function restore(file) {
    if (!file) return;
    let data;
    let items;
    try {
      data = JSON.parse(await file.text());
      items = data.items.map(cleanItem).filter(Boolean);
    } catch {
      return notify(T.msg.badFile, true);
    }
    if (!items.length) return notify(T.msg.badFile, true);
    if (state.items.length && data.currency !== state.currency) return notify(T.msg.otherCurrency.replace("{c}", data.currency), true);
    const known = [...$("ledger-currency").options].some((o) => o.value === data.currency);
    const before = state;
    const merged = new Map([...state.items, ...items].map((i) => [i.id, i]));
    state = { currency: known ? data.currency : state.currency, items: [...merged.values()] };
    if (!save()) state = before;
    else notify(T.msg.restored.replace("{n}", items.length));
    render();
  }

  $("ledger-add").addEventListener("click", () => openForm());
  $("ledger-form").addEventListener("submit", submitForm);
  $("ledger-cancel").addEventListener("click", () => $("ledger-dialog").close());
  $("ledger-form").price.addEventListener("input", proposeFee);
  $("ledger-form").platform.addEventListener("input", proposeFee);
  $("ledger-form").fees.addEventListener("input", () => { feeTouched = true; });
  $("ledger-year").addEventListener("change", render);
  $("ledger-filter").addEventListener("change", render);
  $("ledger-currency").addEventListener("change", (e) => {
    state.currency = e.target.value;
    save();
    render();
  });
  $("ledger-csv").addEventListener("click", () => {
    const comma = new Intl.NumberFormat(locale).formatToParts(1.5).some((p) => p.type === "decimal" && p.value === ",");
    download(`${T.file}-${today()}.csv`, toCsv(state.items, T.csv, comma), "text/csv;charset=utf-8");
  });
  $("ledger-backup").addEventListener("click", () => {
    download(`${T.file}-${today()}.json`, JSON.stringify({ v: 1, ...state }, null, 2), "application/json");
  });
  $("ledger-restore").addEventListener("click", () => $("ledger-restore-file").click());
  $("ledger-restore-file").addEventListener("change", async (e) => {
    await restore(e.target.files[0]);
    e.target.value = "";
  });
  addEventListener("storage", (e) => {
    if (e.key !== KEY) return;
    if (e.newValue === null) state.items = [];
    else load();
    render();
  });

  load();
  render();
})();
