// The playlist shown in the promo pack. Titles, artists, numbers and covers are
// all invented: no real artist's work appears in the store assets.
export const PLAYLIST = {
  title: "Night Drive, Vol. 4",
  user: "Aster Vale",
  tag: "Synthwave",
  likes: "4,812",
  reposts: "326",
  followers: "12.4K",
  updated: "3 days ago",
  path: "/aster-vale/sets/night-drive-vol-4",
  description:
    "Fourteen tracks for empty roads, wet asphalt and city lights. Synthwave, retrowave and a little ambient for the way home.",
};

const slug = (text) => text.toLowerCase().replace(/\W+/g, "-").replace(/-$/, "");
const artwork = (name) => `https://i1.sndcdn.com/artworks-${name}-t500x500.jpg`;

/** title, artist, seconds, cover kind, cover colours (dark to light), plays */
export const TRACKS = [
  ["Neon Tides (Extended Mix)", "Aster Vale", 372, "hills", ["#1a0b3d", "#7a1fd1", "#ff4fa3", "#ffd36b"], "48.2K"],
  ["Glass Harbour", "Mira Okonjo", 254, "waves", ["#02232e", "#0a6c7f", "#3ee0cf", "#eafff9"], "31.9K"],
  ["Afterimage", "Low Orbit", 301, "rings", ["#1b0a0a", "#8c1c13", "#ff7a3d", "#ffe1b8"], "27.4K"],
  ["Paper Satellites", "Juno Fell", 228, "grid", ["#0a1030", "#2643d9", "#6fb1ff", "#f3f7ff"], "22.8K"],
  ["Rooftop Static", "Kestrel & Rye", 276, "bars", ["#12160a", "#4d6b12", "#c8f04a", "#fbffe6"], "19.3K"],
  ["Violet Hour", "Aster Vale", 318, "orb", ["#140a24", "#5a2ea6", "#c59bff", "#fff"], "18.7K"],
  ["Saltwater Radio", "Tomas Lind", 243, "sunset", ["#0d1b3e", "#d1495b", "#edae49", "#fff3d6"], "16.1K"],
  ["Slow Cartography", "Ivo Marlowe", 389, "peaks", ["#0b1d1a", "#1f6f5c", "#8fd6a9", "#f4fff6"], "14.5K"],
  ["Night Bus to Lisbon", "Mira Okonjo", 267, "stripes", ["#2a0d1e", "#b3245f", "#ff8fb1", "#fff0f5"], "12.2K"],
  ["Halogen", "Low Orbit", 212, "burst", ["#1c1400", "#a86b00", "#ffc83d", "#fff9e0"], "11.8K"],
  ["Undertow (Kestrel Remix)", "Juno Fell", 335, "waves", ["#0a0f2a", "#33308f", "#8d7bff", "#ece9ff"], "9,940"],
  ["Second Sunrise", "Tomas Lind", 298, "hills", ["#2b0f14", "#c2452d", "#ffb45e", "#fff2d1"], "8,615"],
  ["Quiet Machinery", "Ivo Marlowe", 356, "grid", ["#101315", "#4a5a63", "#a9c0cb", "#ffffff"], "7,902"],
  ["Last Train, First Light", "Aster Vale", 402, "peaks", ["#120a2b", "#4b3bb5", "#ff8e72", "#ffe9d1"], "7,377"],
].map(([title, artist, duration, kind, colors, plays], index) => {
  const cover = `promo${String(index).padStart(2, "0")}`;
  return {
    title,
    artist,
    duration,
    kind,
    colors,
    plays,
    cover,
    path: `/${slug(artist)}/${slug(title)}`,
    artistPath: `/${slug(artist)}`,
    art: artwork(cover),
  };
});

/** "Playlists from this user" in the sidebar. */
export const SIDEBAR = [
  ["Night Drive, Vol. 3", "rings", ["#07182b", "#125e8a", "#4fd1ff", "#e8faff"], "3,904", "287"],
  ["Harbour Sessions", "sunset", ["#1b0a2e", "#7b2ff7", "#f107a3", "#ffe0f4"], "2,761", "198"],
  ["Tape Hiss & Tides", "stripes", ["#0c1a12", "#1e7d4f", "#69e39b", "#effff5"], "1,935", "142"],
].map(([title, kind, colors, likes, reposts], index) => {
  const cover = `side${index}`;
  return { title, kind, colors, likes, reposts, cover, art: artwork(cover) };
});

export const AVATAR = {
  kind: "sunset",
  colors: ["#22104a", "#7a1fd1", "#ff4fa3", "#ffd36b"],
  cover: "avatars-promo",
  art: "https://i1.sndcdn.com/avatars-promo-t120x120.jpg",
};
