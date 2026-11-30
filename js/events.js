/* Stockwatch: button, form and navigation handlers */
/* ---------- events ---------- */
$("nav").onclick = function (e) {
  var b = e.target.closest("[data-v]");
  if (b) {
    view = b.dataset.v;
    render();
    scrollTo(0, 0);
  }
};
$("view").addEventListener("input", function (e) {
  if (e.target.id === "q") {
    q = e.target.value;
    plist();
  }
});
$("view").addEventListener("change", function (e) {
  if (e.target.name === "pid" && e.target.form && e.target.form.id === "sf") {
    var pf = ptd(e.target.value);
    e.target.form.price.value = pf && +pf.sell_price ? pf.sell_price : "";
    return;
  }
  if (e.target.id === "scanf") {
    var files = [].slice.call(e.target.files); // copy before clearing the input
    e.target.value = ""; // let the same photo be picked again later
    if (!busy) {
      busy = true;
      aiScan(files).finally(function () {
        busy = false;
      });
    }
    return;
  }
  if (e.target.id === "al-on") {
    saveAlerts({ email_enabled: e.target.checked });
    return;
  }
  if (e.target.id === "al-month") {
    saveAlerts({ monthly_enabled: e.target.checked });
    return;
  }
  if (e.target.id === "al-urgent") {
    saveAlerts({ only_urgent: e.target.checked });
    return;
  }
  if (e.target.id === "al-hour") {
    saveAlerts({ send_hour: +e.target.value });
    return;
  }
  if (e.target.id === "phs") {
    phsel = e.target.value;
    render();
    return;
  }
  if (e.target.id === "per") {
    per = e.target.value;
    render();
    return;
  }
  if (e.target.id === "stockSupplier") {
    stockSupplier = e.target.value;
    plist();
    return;
  }
  if (e.target.id === "cat") {
    cat = e.target.value;
    plist();
  }
  if (e.target.id === "low") {
    low = e.target.checked;
    plist();
  }
});
$("view").addEventListener("submit", async function (e) {
  e.preventDefault();
  if (busy) return;
  busy = true;
  var o = {};
  new FormData(e.target).forEach(function (v, k) {
    o[k] = v;
  });
  try {
    if (e.target.id === "rf") {
      // A product already stocked keeps its own price, category and minimum (change those with Edit).
      var kn = knownProduct(o.name);
      await recv({
        name: o.name.trim(),
        qty: +o.qty,
        unit: o.unit.trim(),
        exp: o.exp,
        cost: +o.cost || 0, // blank: the database uses the usual cost
        sell: kn ? 0 : +o.sell || 0,
        category: kn ? "" : o.category,
        min: kn ? 0 : +o.min || 0,
        supplier: (o.supplier || "").trim(),
      });
      toast("Delivery added");
      await refresh();
    }
    if (e.target.id === "sf" && o.pid.indexOf("m:") === 0) {
      var md0 = ptd(o.pid),
        x0 = {};
      // A past date is recorded at noon that day; today's sales use the current time.
      if (o.date && o.date !== ld()) x0.created_at = new Date(o.date + "T12:00:00").toISOString();
      await sellDish(md0, +o.qty, o.price === "" ? +md0.sell_price || 0 : +o.price, x0, !!o.deduct);
    } else if (e.target.id === "sf") {
      var ps = prod(o.pid),
        qs = +o.qty,
        pp = o.price === "" ? +ps.sell_price || 0 : +o.price,
        x = {};
      if (o.date && o.date !== ld()) x.created_at = new Date(o.date + "T12:00:00").toISOString();
      if (o.type === "sold") x.price = pp;
      await logSale(ps, qs, o.type, x, !!o.deduct);
      toast(
        (o.type === "sold" ? "Sold " : "Used ") +
          qs +
          " " +
          ps.unit +
          " of " +
          ps.name +
          (o.type === "sold" ? " · " + money(qs * pp) : ""),
      );
    }
    if (e.target.id === "wf") {
      var p = prod(o.pid);
      if (p) {
        await take(p, +o.qty, "wasted", o.reason);
        toast("Waste logged");
      }
    }
  } catch (x) {
    toast(x.message || "Something went wrong");
  } finally {
    busy = false;
  }
});
$("view").onclick = async function (e) {
  var t = e.target.closest("[data-a]");
  if (!t) return;
  if (busy) return;
  busy = true;
  var a = t.dataset.a,
    id = t.dataset.id;
  try {
    if (a === "asread") {
      await aiSalesRead();
    } else if (a === "asimp") {
      await aiSalesImport();
    } else if (a === "sellq") {
      var bq = B.find(function (x) {
          return x.id === id;
        }),
        pq = prod(bq.product_id);
      ask(
        "Sold: " + pq.name,
        [
          { k: "qty", l: "How many " + pq.unit + " sold?", t: "number", v: 1 },
          { k: "price", l: "Price each ($)", t: "number", v: pq.sell_price || 0 },
        ],
        async function (o) {
          var n = +o.qty;
          if (!(n > 0)) return toast("Enter a quantity.");
          await take(pq, n, "sold", null, { price: +o.price || 0 });
          toast(
            "Sold " + n + " " + pq.unit + " of " + pq.name + " · " + money(n * (+o.price || 0)),
          );
        },
        "Record sale",
      );
    } else if (a === "go") {
      view = id;
      render();
      scrollTo(0, 0);
    } else if (a === "sadd") {
      supForm();
    } else if (a === "sed") {
      supForm(
        SU.find(function (x) {
          return x.id === id;
        }),
      );
    } else if (a === "sdel") {
      if (confirm("Delete this supplier? Products keep their history but lose the link.")) {
        var sr = await sb.from("suppliers").delete().eq("id", id);
        if (sr.error) return toast(sr.error.message);
        await refresh();
      }
    } else if (a === "scopy") {
      var gl = recs().filter(function (r) {
        return id === "none" ? !r.s : r.s && r.s.id === id;
      });
      try {
        await navigator.clipboard.writeText(
          ordTxt(
            gl,
            SU.find(function (x) {
              return x.id === id;
            }),
          ),
        );
        toast("Order list copied");
      } catch (x) {
        toast("Could not copy. Use the email link instead.");
      }
    } else if (a === "ai") {
      await aiRead();
    } else if (a === "simp") {
      var tx = $("st").value.trim(),
        fl = $("sf2").files[0],
        dd = $("sded").checked;
      if (fl) {
        var rd = new FileReader();
        rd.onload = function (ev) {
          salesImport(ev.target.result, dd);
        };
        rd.readAsText(fl);
      } else if (tx) await salesImport(tx, dd);
      else toast("Paste sales or choose a file first.");
    } else if (a === "expm") {
      var R2 = range(),
        L = ["date,type,product,qty,cost,revenue,reason"];
      M.filter(function (m) {
        var t = new Date(m.created_at).getTime();
        return t >= R2.a && t < R2.b;
      }).forEach(function (m) {
        L.push(
          [
            m.created_at.slice(0, 10),
            m.type,
            '"' + String(m.product_name || "").replace(/"/g, '""') + '"',
            m.qty,
            m.value,
            m.revenue || 0,
            '"' + String(m.reason || "").replace(/"/g, '""') + '"',
          ].join(","),
        );
      });
      var lk = document.createElement("a");
      lk.href = URL.createObjectURL(new Blob([L.join("\n")], { type: "text/csv" }));
      lk.download = "stockwatch-report-" + per + ".csv";
      lk.click();
    } else if (a === "airm") {
      t.closest(".airow").remove();
    } else if (a === "aiimp") {
      await aiImport();
    } else if (a === "u1") {
      var bu = B.find(function (x) {
          return x.id === id;
        }),
        pu = prod(bu.product_id),
        n1 = Math.min(1, +bu.qty),
        sn = Object.assign({}, bu);
      var r1 =
        +bu.qty <= 1
          ? await sb.from("batches").delete().eq("id", id)
          : await sb
              .from("batches")
              .update({ qty: num(+bu.qty - 1) })
              .eq("id", id);
      if (r1.error) return toast(r1.error.message);
      var m1 = histErr(
        await mv(pu, "sold", n1, n1 * bu.cost, null, { revenue: n1 * (+pu.sell_price || 0) }),
      );
      await refresh();
      toast(
        "Sold 1 " +
          pu.unit +
          " of " +
          pu.name +
          " · " +
          num(Math.max(0, bu.qty - 1)) +
          " left" +
          (+pu.sell_price ? "" : " · no sell price set, revenue $0"),
        async function () {
          var u = await sb.from("batches").upsert(sn);
          if (u.error) throw u.error;
          if (m1.data) await sb.from("movements").delete().eq("id", m1.data.id);
        },
      );
    } else if (a === "throw") {
      var bt = B.find(function (x) {
          return x.id === id;
        }),
        pt = prod(bt.product_id),
        sn2 = Object.assign({}, bt);
      var r2 = await sb.from("batches").delete().eq("id", id);
      if (r2.error) return toast(r2.error.message);
      var m2 = histErr(
        await mv(
          pt,
          "wasted",
          bt.qty,
          bt.qty * bt.cost,
          dl(bt.exp) < 0 ? "Expired" : "Thrown away",
        ),
      );
      await refresh();
      toast(
        "Threw away " +
          num(bt.qty) +
          " " +
          pt.unit +
          " of " +
          pt.name +
          " · " +
          money(bt.qty * bt.cost) +
          " logged as waste",
        async function () {
          var u = await sb.from("batches").upsert(sn2);
          if (u.error) throw u.error;
          if (m2.data) await sb.from("movements").delete().eq("id", m2.data.id);
        },
      );
    } else if (a === "use") {
      var p = prod(id);
      ask(
        "Use " + p.name,
        [{ k: "qty", l: "How many " + p.unit + "?", t: "number", v: 1 }],
        async function (o) {
          if (+o.qty > 0) await take(p, +o.qty, "used");
        },
      );
    } else if (a === "disc") {
      var b = B.find(function (x) {
          return x.id === id;
        }),
        pp = prod(b.product_id);
      ask(
        "Discard " + pp.name,
        [{ k: "reason", l: "Reason", options: REASONS, v: dl(b.exp) < 0 ? "Expired" : "Spoiled" }],
        async function (o) {
          var r = await sb.from("batches").delete().eq("id", id);
          if (r.error) return toast(r.error.message);
          await mv(pp, "wasted", b.qty, b.qty * b.cost, o.reason);
          await refresh();
          toast("Discarded and logged as waste");
        },
      );
    } else if (a === "eb") {
      var b2 = B.find(function (x) {
          return x.id === id;
        }),
        p2 = prod(b2.product_id);
      ask(
        "Edit batch of " + p2.name,
        [
          { k: "qty", l: "Quantity (" + p2.unit + ")", t: "number", v: b2.qty },
          { k: "exp", l: "Expires", t: "date", v: b2.exp },
          {
            k: "supplier",
            l: "Supplier for this delivery",
            options: ["(none)"].concat(
              SU.map(function (x) {
                return x.name;
              }),
              b2.supplier &&
                SU.every(function (x) {
                  return x.name !== b2.supplier;
                })
                ? [b2.supplier]
                : [],
            ),
            v: b2.supplier || "(none)",
          },
        ].concat(
          can("costs") ? [{ k: "cost", l: "Cost per unit ($)", t: "number", v: b2.cost }] : [],
        ),
        async function (o) {
          var upd = {
            qty: +o.qty,
            exp: o.exp || null,
            supplier: o.supplier === "(none)" ? null : o.supplier,
          };
          if ("cost" in o) upd.cost = +o.cost || 0; // staff never see or change costs
          var r = await sb.from("batches").update(upd).eq("id", id);
          if (r.error) return toast(r.error.message);
          if (+o.qty !== +b2.qty)
            await mv(
              p2,
              "adjusted",
              Math.abs(+o.qty - b2.qty),
              0,
              +o.qty > b2.qty ? "Count up" : "Count down",
            );
          await refresh();
          toast("Batch saved");
        },
      );
    } else if (a === "ep") {
      editP(prod(id));
    } else if (a === "pused") {
      var pu2 = prod(id);
      ask(
        "Used: " + pu2.name,
        [
          {
            k: "qty",
            l: "How many " + pu2.unit + " used? (" + num(tot(pu2)) + " in stock)",
            t: "number",
            v: 1,
          },
          {
            k: "why",
            l: "Used for",
            options: ["Prep / other", "Staff meal", "Sample"].concat(
              MENU.map(function (d) {
                return d.name;
              }),
            ),
          },
        ],
        async function (o) {
          var n = +o.qty;
          if (!(n > 0)) return toast("Enter a quantity.");
          await take(
            pu2,
            n,
            "used",
            MENU.some(function (d) {
              return d.name === o.why;
            })
              ? "Menu: " + o.why
              : o.why,
          );
          toast("Logged " + n + " " + pu2.unit + " of " + pu2.name + " used for " + o.why);
        },
        "Log usage",
      );
    } else if (a === "amread") {
      await aiRecipes();
    } else if (a === "amrm") {
      aiMenu[+id] = null;
      t.closest(".item").remove();
    } else if (a === "amadd") {
      await aiMenuAdd();
    } else if (a === "insai") {
      await aiInsights();
    } else if (a === "dstat") {
      var fx = FIND.find(function (k) {
        return k.key === id;
      });
      if (!fx) return toast("That finding changed. Refresh and try again.");
      var sx = t.dataset.s,
        row = {
          business_id: biz.id,
          key: fx.key,
          kind: fx.kind,
          product_id: fx.pid || null,
          title: fx.title,
          status: sx,
        };
      if (sx === "done" || sx === "testing") {
        row.acted_at = new Date().toISOString();
        row.baseline = baseline(fx.pid);
      }
      var dr = await sb.from("decisions").upsert(row, { onConflict: "business_id,key" });
      if (dr.error) return toast(dr.error.message + " (Run the decisions SQL in Supabase first.)");
      await refresh();
      toast(
        sx === "dismissed"
          ? "Dismissed"
          : sx === "testing"
            ? "Tracking this change"
            : "Marked done",
      );
    } else if (a === "install") {
      await doInstall();
    } else if (a === "insthide") {
      try {
        localStorage.setItem("sw_inst_hide", "1");
      } catch (e) {}
      render();
    } else if (a === "aitest") {
      await aiTest();
    } else if (a === "altest") {
      await alertTest();
    } else if (a === "altestm") {
      await alertTest(true);
    } else if (a === "itab") {
      itab = id;
      render();
      scrollTo(0, 0);
    } else if (a === "scan") {
      $("scanf").click();
    } else if (a === "prod") {
      openProduct(id);
    } else if (a === "pcount") {
      correctCount(prod(id));
    } else if (a === "precv") {
      receiveMore(prod(id));
    } else if (a === "tmore") {
      todayAll[id] = !todayAll[id];
      render();
    } else if (a === "clrexp") {
      await throwExpired(null);
    } else if (a === "threxp") {
      await throwExpired(id);
    } else if (a === "madd") {
      menuForm();
    } else if (a === "dedit") {
      menuForm(
        MENU.find(function (d) {
          return d.id === id;
        }),
      );
    } else if (a === "ddel") {
      if (confirm("Delete this menu item? Past sales stay in your history.")) {
        var dr = await sb.from("menu_items").delete().eq("id", id);
        if (dr.error) return toast(dr.error.message);
        await refresh();
      }
    } else if (a === "dsell") {
      var dd0 = MENU.find(function (d) {
        return d.id === id;
      });
      ask(
        "Sold: " + dd0.name,
        [
          { k: "qty", l: "How many sold?", t: "number", v: 1 },
          { k: "price", l: "Price each ($)", t: "number", v: dd0.sell_price || 0 },
        ],
        async function (o) {
          var n = +o.qty;
          if (!(n > 0)) return toast("Enter a quantity.");
          try {
            await sellDish(dd0, n, +o.price || 0, {}, true);
          } catch (e) {
            toast(e.message);
          }
        },
        "Record sale",
      );
    } else if (a === "tog") {
      openP[id] = !openP[id];
      plist();
    } else if (a === "pu1") {
      var pa = prod(id);
      await sellP(pa, 1, +pa.sell_price || 0);
    } else if (a === "psell") {
      var pb = prod(id);
      ask(
        "Sold: " + pb.name,
        [
          {
            k: "qty",
            l: "How many " + pb.unit + " sold? (" + num(tot(pb)) + " in stock)",
            t: "number",
            v: 1,
          },
          { k: "price", l: "Price each ($)", t: "number", v: pb.sell_price || 0 },
        ],
        async function (o) {
          var n = +o.qty;
          if (!(n > 0)) return toast("Enter a quantity.");
          await sellP(pb, n, +o.price || 0);
        },
        "Record sale",
      );
    } else if (a === "pthrow") {
      var pc = prod(id),
        ex = bs(pc)
          .filter(function (z) {
            return dl(z.exp) < 0;
          })
          .reduce(function (a, z) {
            return a + +z.qty;
          }, 0);
      ask(
        "Throw away: " + pc.name,
        [
          {
            k: "qty",
            l:
              "How many " +
              pc.unit +
              "? (" +
              num(tot(pc)) +
              " in stock" +
              (ex ? ", " + num(ex) + " expired" : "") +
              ")",
            t: "number",
            v: ex || 1,
          },
          { k: "reason", l: "Reason", options: REASONS, v: ex ? "Expired" : "Spoiled" },
        ],
        async function (o) {
          var n = +o.qty;
          if (!(n > 0)) return toast("Enter a quantity.");
          await wasteP(pc, n, o.reason);
        },
        "Throw away",
      );
    } else if (a === "imp") {
      var txt = $("csvt").value,
        f = $("csvf").files[0];
      var run = async function (text) {
        var rows = csv(text);
        if (!rows.length) {
          $("iout").textContent = "No rows found.";
          return;
        }
        var h = rows[0].map(hmap),
          has = h.indexOf("name") >= 0 && h.indexOf("qty") >= 0,
          col = {};
        (has ? h : ["name", "qty", "unit", "exp", "cost", "category", "min", "supplier"]).forEach(
          function (k, i) {
            if (!(k in col)) col[k] = i;
          },
        );
        var ok = 0,
          skip = 0,
          fe = "";
        $("iout").textContent = "Importing…";
        for (var i = has ? 1 : 0; i < rows.length; i++) {
          var r = rows[i],
            g = function (k) {
              return col[k] >= 0 ? r[col[k]] || "" : "";
            },
            qty = parseFloat(g("qty").replace(/[^0-9.\-]/g, ""));
          if (!g("name") || !(qty > 0)) {
            skip++;
            continue;
          }
          var ex = /^\d{4}-\d{2}-\d{2}/.test(g("exp")) ? g("exp").slice(0, 10) : "";
          try {
            await recv({
              name: g("name"),
              qty: qty,
              unit: g("unit"),
              exp: ex,
              cost: parseFloat(g("cost").replace(/[^0-9.]/g, "")) || 0,
              category: g("category"),
              min: parseFloat(g("min")) || 0,
              supplier: g("supplier"),
              sell: parseFloat(g("sell").replace(/[^0-9.]/g, "")) || 0,
            });
            ok++;
          } catch (x) {
            skip++;
            if (!fe) fe = x.message;
          }
        }
        await load();
        toast(
          "Imported " +
            ok +
            " batches" +
            (skip ? ", skipped " + skip + (fe ? ". First error: " + fe : "") : ""),
        );
      };
      if (f) {
        var rd = new FileReader();
        rd.onload = function (ev) {
          run(ev.target.result);
        };
        rd.readAsText(f);
      } else if (txt.trim()) run(txt);
      else $("iout").textContent = "Paste CSV text or choose a file first.";
    } else if (a === "exp") {
      var L = ["name,qty,unit,exp,cost,category,min,supplier"];
      B.forEach(function (b) {
        var p = prod(b.product_id);
        L.push(
          [
            '"' + p.name.replace(/"/g, '""') + '"',
            b.qty,
            p.unit,
            b.exp || "",
            can("costs") ? b.cost : "",
            p.category,
            p.min_qty,
            '"' + (b.supplier || "").replace(/"/g, '""') + '"',
          ].join(","),
        );
      });
      var l = document.createElement("a");
      l.href = URL.createObjectURL(new Blob([L.join("\n")], { type: "text/csv" }));
      l.download = "stockwatch-" + new Date().toISOString().slice(0, 10) + ".csv";
      l.click();
    } else if (a === "out") {
      await sb.auth.signOut();
    }
  } catch (x) {
    toast(x.message || "Something went wrong");
  } finally {
    busy = false;
  }
};
