"use strict";

const stores = new Map([
  ["", "All stores"],
  ["epic games store", "Epic Games Store"],
  ["steam", "Steam"],
  ["gog", "GOG"],
  ["itch.io", "itch.io"],
  ["amazon", "Amazon Prime"],
  ["nintendo switch", "Nintendo Switch"]
]);
const sources = [
  {
    name: "PC", filters: ["epic games store", "steam", "gog", "itch.io"], offers: [],
    url: "https://www.gamerpower.com/api/giveaways?type=game",
    normalize: (item, now) => toGamerPowerOffer(item, now, false)
  },
  {
    name: "Switch", filters: ["nintendo switch"], offers: [],
    url: "https://www.gamerpower.com/api/giveaways?platform=switch&type=game",
    normalize: (item, now) => toGamerPowerOffer(item, now, true)
  },
  {
    name: "Amazon US", filters: ["amazon", "epic games store", "gog", "steam"], offers: [],
    url: "https://luna-api.lunaplaynite.workers.dev/games?region=US",
    normalize: toAmazonOffer
  }
];
const redemptionStores = new Map([
  ["epic", "Epic Games Store"], ["gog", "GOG"], ["amazon", "Amazon Games app"], ["steam", "Steam"]
]);
const dateFormat = new Intl.DateTimeFormat(undefined, {
  month: "short", day: "numeric", year: "numeric",
  hour: "numeric", minute: "2-digit", timeZoneName: "short"
});
const easternFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", timeZoneName: "longOffset"
});

const filters = document.querySelector("#filters");
const refreshButton = document.querySelector("#refresh");
const sortSelect = document.querySelector("#sort");
const status = document.querySelector("#status");
const empty = document.querySelector("#empty");
const grid = document.querySelector("#games");
const template = document.querySelector("#game-card");
let selectedStore = "";
let refreshing = false;

function httpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function parseDeadline(value) {
  if (typeof value !== "string") return NaN;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) {
    // GamerPower omits the time zone. Estimate these wall times in US Eastern.
    const wall = value.replace(" ", "T");
    const utc = Date.parse(wall + "Z");
    if (!Number.isFinite(utc)) return NaN;
    const offset = (time) => easternFormat.formatToParts(time)
      .find((part) => part.type === "timeZoneName").value.replace("GMT", "");
    return Date.parse(wall + offset(Date.parse(wall + offset(utc))));
  }
  return /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? Date.parse(value) : NaN;
}

function toGamerPowerOffer(item, now, isSwitch) {
  if (item?.type !== "Game" || item.status !== "Active") return null;
  const platforms = String(item.platforms ?? "").split(",").map((name) => name.trim().toLowerCase());
  const tags = isSwitch
    ? ["nintendo switch"]
    : sources[0].filters.filter((name) => platforms.includes(name));
  if (isSwitch && !platforms.some((name) => ["switch", "nintendo switch", "nintendo"].includes(name))) return null;
  const deadline = parseDeadline(item.end_date);
  const url = httpsUrl(item.open_giveaway_url) ?? httpsUrl(item.gamerpower_url);
  const title = String(item.title ?? "").trim();
  if (!tags.length || !(deadline > now) || !url || !title) return null;

  const description = `${title} ${item.description ?? ""}`;
  const temporary = /\b(?:free[ -]weekends?|free[ -]to[ -]play|free[ -]trial|play for free until|playtest|open beta|closed beta|demo(?: version)?|DLC|game trials?)\b/i;
  const permanent = /\b(?:free[ -]to[ -]keep|keep (?:it|the game|your copy) (?:forever|permanently)|add (?:it|the game) to your (?:account|library)|download or claim)\b/i;
  const price = Number(String(item.worth ?? "").replace(/^\$/, ""));
  if (temporary.test(description)) return null;
  if (!(price > 0) && !permanent.test(`${description} ${item.instructions ?? ""}`)) return null;

  return {
    title, tags, deadline, url, image: httpsUrl(item.image) ?? httpsUrl(item.thumbnail),
    listedAt: parseDeadline(item.published_date),
    requirements: isSwitch ? "Check the offer for eShop region and ownership requirements." : ""
  };
}

function toAmazonOffer(item, now) {
  if (item?.category !== "claims" || !["active", "new"].includes(item.status)) return null;
  const url = httpsUrl(item.url);
  const title = typeof item.name === "string" ? item.name.trim() : "";
  if (!url || !/^https:\/\/luna\.amazon\.com\/claims\/[^/]+\/dp\//.test(url) || !title) return null;
  const starts = parseDeadline(item.claim_start);
  const deadline = item.claim_end == null ? Infinity : parseDeadline(item.claim_end);
  if ((item.claim_start != null && !(starts <= now)) || !(deadline > now)) return null;

  const redemption = redemptionStores.get(item.claim_store);
  const platform = redemption?.toLowerCase();
  const landscape = httpsUrl(item.images?.landscape);
  return {
    title, deadline, url, redemption, prime: true,
    listedAt: Number.isFinite(starts) ? starts : parseDeadline(item.added_at),
    tags: stores.has(platform) ? ["amazon", platform] : ["amazon"],
    image: landscape ?? httpsUrl(item.images?.portrait), contain: !landscape
  };
}

function compareOffers(a, b, sortOrder) {
  if (sortOrder === "newest") {
    const aListed = Number.isFinite(a.listedAt) ? a.listedAt : -Infinity;
    const bListed = Number.isFinite(b.listedAt) ? b.listedAt : -Infinity;
    if (aListed !== bListed) return bListed - aListed;
  }
  return (a.deadline - b.deadline) || a.title.localeCompare(b.title);
}

function render() {
  const now = Date.now();
  const relevant = sources.filter((source) => !selectedStore || source.filters.includes(selectedStore));
  const visible = relevant.flatMap((source) => source.offers)
    .filter((offer) => offer.deadline > now && (!selectedStore || offer.tags.includes(selectedStore)))
    .sort((a, b) => compareOffers(a, b, sortSelect.value));
  const summaries = relevant.map(({ name, loading, failed, checkedAt }) => {
    if (loading) return `${name} updating…`;
    if (failed) return checkedAt
      ? `${name} unavailable (last checked ${dateFormat.format(checkedAt)})`
      : `${name} unavailable`;
    return `${name} checked ${dateFormat.format(checkedAt)}`;
  });
  status.textContent = [`${visible.length} ${visible.length === 1 ? "offer" : "offers"}`, ...summaries].join(" · ");
  empty.hidden = Boolean(visible.length) || relevant.some((source) => source.loading || source.failed);
  empty.textContent = selectedStore
    ? `No matching giveaways for ${stores.get(selectedStore)} in the latest results.`
    : "No matching giveaways in the latest results.";

  const fragment = document.createDocumentFragment();
  for (const offer of visible) {
    const card = template.content.cloneNode(true);
    const image = card.querySelector("img");
    if (offer.image) {
      image.classList.toggle("contain", Boolean(offer.contain));
      image.addEventListener("error", () => image.remove(), { once: true });
      image.src = offer.image;
    } else image.remove();
    card.querySelector(".store").textContent = offer.prime
      ? `Prime required${offer.redemption ? " · Redeem via " + offer.redemption : ""}`
      : offer.tags.map((name) => stores.get(name)).join(" · ");
    card.querySelector("h2").textContent = offer.title;
    const deadline = card.querySelector(".deadline");
    if (Number.isFinite(offer.deadline)) {
      const time = document.createElement("time");
      time.dateTime = new Date(offer.deadline).toISOString();
      time.textContent = dateFormat.format(offer.deadline);
      deadline.append(offer.prime ? "Claim by " : "Ends around ", time);
    } else deadline.textContent = "Check Luna for the claim deadline.";
    const requirements = card.querySelector(".requirements");
    if (offer.requirements) {
      requirements.hidden = false;
      requirements.textContent = offer.requirements;
    }
    const claim = card.querySelector(".claim");
    claim.href = offer.url;
    if (offer.prime) claim.textContent = "Claim on Luna ↗";
    claim.setAttribute("aria-label", `Claim ${offer.title} (opens in a new tab)`);
    fragment.append(card);
  }
  grid.replaceChildren(fragment);
}

async function loadFeed(source) {
  try {
    const response = await fetch(source.url, {
      credentials: "omit", cache: "no-cache", signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error(`Feed returned HTTP ${response.status}`);
    const data = response.status === 201 || response.status === 204 ? [] : await response.json();
    const rows = Array.isArray(data) ? data : data?.games;
    if (!Array.isArray(rows)) throw new Error("Unexpected giveaway feed");
    const now = Date.now();
    const offers = rows.map((row) => source.normalize(row, now)).filter(Boolean);
    source.offers = [...new Map(offers.map((offer) => [offer.url, offer])).values()];
    source.checkedAt = now;
    source.failed = false;
  } catch {
    source.failed = true;
  } finally {
    source.loading = false;
    render();
  }
}

async function refresh() {
  if (refreshing) return;
  refreshing = true;
  refreshButton.disabled = true;
  for (const source of sources) source.loading = true;
  render();
  try {
    await Promise.all(sources.map(loadFeed));
  } finally {
    refreshing = false;
    refreshButton.disabled = false;
  }
}

for (const [key, name] of stores) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = name;
  button.setAttribute("aria-pressed", String(key === selectedStore));
  button.addEventListener("click", () => {
    selectedStore = key;
    filters.querySelector('[aria-pressed="true"]').setAttribute("aria-pressed", "false");
    button.setAttribute("aria-pressed", "true");
    render();
  });
  filters.append(button);
}

refreshButton.addEventListener("click", refresh);
sortSelect.addEventListener("change", render);
setInterval(refresh, 10 * 60 * 1000);
setInterval(() => {
  const now = Date.now();
  let changed = false;
  for (const source of sources) {
    const active = source.offers.filter((offer) => offer.deadline > now);
    if (active.length !== source.offers.length) {
      source.offers = active;
      changed = true;
    }
  }
  if (changed) render();
}, 1000);
refresh();
