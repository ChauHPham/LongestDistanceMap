import express from "express";
import fetch from "node-fetch";
const app = express();
const cache = new Map();
app.get("/api/overpass", async (req, res) => {
  const { s, w, n, e } = req.query;
  if (![s,w,n,e].every(Boolean)) return res.status(400).json({ error: "missing_bbox" });
  const key = `${s},${w},${n},${e}`;
  if (cache.has(key)) return res.set("Cache-Control","public, max-age=300").json(cache.get(key));
  const url = `https://overpass-api.de/api/interpreter?data=[out:json][timeout:30];(way["highway"](${s},${w},${n},${e});>;);out geom;`;
  try {
    const r = await fetch(url, { headers: { "User-Agent": "ParodyMaps/1.0" } });
    if (!r.ok) return res.status(r.status).json({ error: "overpass_error" });
    const json = await r.json();
    cache.set(key, json);
    res.set("Cache-Control","public, max-age=300").json(json);
  } catch {
    res.status(502).json({ error: "proxy_failed" });
  }
});
app.listen(3001, () => console.log("Overpass proxy running on :3001"));
