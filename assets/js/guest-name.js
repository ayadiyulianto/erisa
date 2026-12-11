// Guest name on the cover, from ?to= (or ?kepada=): a phone number from the guest list, or a name.
import { readConfig } from "./album-common.js";
import { looksLikePhone, lookupGuest } from "./guests.js";

const params = new URLSearchParams(location.search);
const raw = (params.get("to") || params.get("kepada") || "").replace(/\s+/g, " ").trim();
const nameEl = document.getElementById("guest-name");

function showGuest(name) {
  const guest = name.slice(0, 80);
  if (!guest) return;
  nameEl.textContent = guest; // textContent => never parsed as HTML
  const wishName = document.getElementById("wish-name");
  if (wishName && !wishName.value) wishName.value = guest.slice(0, 50);
  const albumLink = document.getElementById("album-link");
  if (albumLink) albumLink.search = "?to=" + encodeURIComponent(guest.slice(0, 50));
}

if (looksLikePhone(raw)) {
  // Until the name arrives the line stays blank instead of flashing "Tamu Undangan".
  nameEl.classList.add("is-loading");
  lookupGuest(readConfig(), raw)
    .then(showGuest)
    .finally(() => nameEl.classList.remove("is-loading"));
} else {
  showGuest(raw);
}
