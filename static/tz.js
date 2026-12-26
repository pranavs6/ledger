(function () {
  try {
    var z = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!z) return;
    var m = document.cookie.match(/(?:^|; )tz=([^;]*)/);
    if (!m || decodeURIComponent(m[1]) !== z) {
      document.cookie = "tz=" + encodeURIComponent(z) + "; path=/; max-age=31536000; samesite=lax" + (location.protocol === "https:" ? "; secure" : "");
    }
    var key = "lg-tz-reload";
    var shown = document.documentElement.getAttribute("data-tz");
    if (shown && shown !== z) {
      if (sessionStorage.getItem(key) !== z) {
        sessionStorage.setItem(key, z);
        location.reload();
      }
    } else {
      sessionStorage.removeItem(key);
    }
  } catch (e) {}
})();
