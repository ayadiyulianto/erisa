(function () {
  "use strict";

  var config = {};
  try { config = JSON.parse(document.getElementById("wedding-config").textContent); } catch (e) {}

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  // ---------- Toast ----------
  var toastEl = $("#toast");
  var toastTimer;
  function toast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove("show"); }, 2200);
  }
  window.weddingToast = toast;

  // ---------- Guest name from URL (?to=Nama or ?kepada=Nama) ----------
  var params = new URLSearchParams(window.location.search);
  var guest = (params.get("to") || params.get("kepada") || "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (guest) {
    $("#guest-name").textContent = guest; // textContent => never parsed as HTML
    var nameInput = $("#wish-name");
    if (nameInput) nameInput.value = guest.slice(0, 50);
    var albumLink = $("#album-link");
    if (albumLink) albumLink.href += "?to=" + encodeURIComponent(guest.slice(0, 50));
  }

  // ---------- Music ----------
  var audio = $("#bg-music");
  var musicBtn = $("#music-toggle");
  function setPlaying(on) {
    musicBtn.classList.toggle("playing", on);
    musicBtn.setAttribute("aria-pressed", on ? "true" : "false");
  }
  function playMusic() {
    var p = audio.play();
    if (p && p.then) p.then(function () { setPlaying(true); }).catch(function () { setPlaying(false); });
    else setPlaying(true);
  }
  musicBtn.addEventListener("click", function () {
    if (audio.paused) playMusic();
    else { audio.pause(); setPlaying(false); }
  });
  var resumeOnVisible = false;
  document.addEventListener("visibilitychange", function () {
    if (document.hidden && !audio.paused) { resumeOnVisible = true; audio.pause(); setPlaying(false); }
    else if (!document.hidden && resumeOnVisible) { resumeOnVisible = false; playMusic(); }
  });

  // ---------- Open invitation ----------
  var cover = $("#cover");
  $("#open-invitation").addEventListener("click", function () {
    window.scrollTo(0, 0);
    cover.classList.add("opened");
    document.body.classList.remove("locked");
    musicBtn.hidden = false;
    $("#bottom-nav").hidden = false;
    playMusic();
    setTimeout(function () { cover.hidden = true; }, 1200);
  });

  // ---------- Scroll reveal ----------
  var revealEls = $$("[data-reveal]");
  if ("IntersectionObserver" in window) {
    var revealObs = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) { en.target.classList.add("show"); revealObs.unobserve(en.target); }
      });
    }, { threshold: 0.15, rootMargin: "0px 0px -40px 0px" });
    revealEls.forEach(function (el) { revealObs.observe(el); });
  } else {
    revealEls.forEach(function (el) { el.classList.add("show"); });
  }

  // ---------- Countdown ----------
  var target = new Date(config.eventStart).getTime();
  var units = {};
  $$("#timer [data-unit]").forEach(function (el) { units[el.getAttribute("data-unit")] = el; });
  function pad(n) { return n < 10 ? "0" + n : String(n); }
  function tick() {
    var diff = target - Date.now();
    if (isNaN(diff)) return;
    if (diff <= 0) {
      Object.keys(units).forEach(function (k) { units[k].textContent = "00"; });
      $("#timer-done").hidden = false;
      clearInterval(timerId);
      return;
    }
    var s = Math.floor(diff / 1000);
    units.days.textContent = pad(Math.floor(s / 86400));
    units.hours.textContent = pad(Math.floor((s % 86400) / 3600));
    units.minutes.textContent = pad(Math.floor((s % 3600) / 60));
    units.seconds.textContent = pad(s % 60);
  }
  var timerId = setInterval(tick, 1000);
  tick();

  // ---------- Google Calendar link ----------
  var cal = $("#add-calendar");
  if (cal) {
    var fmt = function (iso) { return new Date(iso).toISOString().replace(/[-:]|\.\d{3}/g, ""); };
    try {
      var q = new URLSearchParams({
        action: "TEMPLATE",
        text: cal.getAttribute("data-title"),
        dates: fmt(cal.getAttribute("data-start")) + "/" + fmt(cal.getAttribute("data-end")),
        location: cal.getAttribute("data-location"),
        details: "Undangan " + cal.getAttribute("data-title") + " — " + window.location.origin + window.location.pathname
      });
      cal.href = "https://calendar.google.com/calendar/render?" + q.toString();
    } catch (e) {}
  }

  // ---------- Bottom nav active state ----------
  var navLinks = $$("#bottom-nav a");
  if ("IntersectionObserver" in window) {
    var navObs = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        var id = "#" + en.target.id;
        navLinks.forEach(function (a) { a.classList.toggle("active", a.getAttribute("href") === id); });
      });
    }, { rootMargin: "-45% 0px -50% 0px" });
    navLinks.forEach(function (a) {
      var sec = document.querySelector(a.getAttribute("href"));
      if (sec) navObs.observe(sec);
    });
  }

  // ---------- Gallery lightbox ----------
  var lb = $("#lightbox");
  var lbImg = $("#lightbox-img");
  var items = $$(".gallery__item img");
  var current = 0;
  function show(i) {
    current = (i + items.length) % items.length;
    lbImg.src = items[current].src;
    lbImg.alt = items[current].alt;
  }
  function openLb(i) { show(i); lb.hidden = false; document.body.style.overflow = "hidden"; }
  function closeLb() { lb.hidden = true; document.body.style.overflow = ""; }
  $$(".gallery__item").forEach(function (btn) {
    btn.addEventListener("click", function () { openLb(parseInt(btn.getAttribute("data-index"), 10)); });
  });
  lb.addEventListener("click", function (e) {
    var act = e.target.getAttribute("data-lb");
    if (act === "close" || e.target === lb) closeLb();
    else if (act === "prev") show(current - 1);
    else if (act === "next") show(current + 1);
  });
  document.addEventListener("keydown", function (e) {
    if (lb.hidden) return;
    if (e.key === "Escape") closeLb();
    else if (e.key === "ArrowLeft") show(current - 1);
    else if (e.key === "ArrowRight") show(current + 1);
  });
  var touchX = null;
  lb.addEventListener("touchstart", function (e) { touchX = e.touches[0].clientX; }, { passive: true });
  lb.addEventListener("touchend", function (e) {
    if (touchX === null) return;
    var dx = e.changedTouches[0].clientX - touchX;
    if (Math.abs(dx) > 50) show(current + (dx < 0 ? 1 : -1));
    touchX = null;
  });

  // ---------- Gift ----------
  var giftToggle = $("#gift-toggle");
  var giftList = $("#gift-list");
  giftToggle.addEventListener("click", function () {
    var open = giftList.hidden;
    giftList.hidden = !open;
    giftToggle.setAttribute("aria-expanded", open ? "true" : "false");
  });

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    return new Promise(function (resolve, reject) {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy") ? resolve() : reject(); } catch (e) { reject(e); }
      document.body.removeChild(ta);
    });
  }
  $$("[data-copy]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      copyText(btn.getAttribute("data-copy"))
        .then(function () { toast("Berhasil disalin ✓"); })
        .catch(function () { toast("Gagal menyalin, silakan salin manual"); });
    });
  });

  // ---------- Wish form char counter ----------
  var msg = $("#wish-message");
  var count = $("#wish-count");
  if (msg && count) {
    msg.addEventListener("input", function () { count.textContent = msg.value.length + "/500"; });
  }
})();
