import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import Globe from "react-globe.gl";
import { feature } from "topojson-client";
import { Search, Map as MapIcon, Globe as GlobeIcon } from "lucide-react";
import { geoPath, geoNaturalEarth1, geoCentroid } from "d3-geo";
import { NewsWidget } from "./NewsWidget";

const WORLD_ATLAS_URL =
  "https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json";
const WORLD_NAMES_URL = "https://unpkg.com/world-atlas@1/world/110m.tsv";

function App() {
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
  const globeRef = useRef();

  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth < 768);
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const [countries, setCountries] = useState([]);
  const [selected, setSelected] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorText, setErrorText] = useState("");
  const abortRef = useRef(null);
  const cacheRef = useRef(new Map());

  const [mode, setMode] = useState("globe");
  const [searchQuery, setSearchQuery] = useState("");
  const [isSearching, setIsSearching] = useState(false);
  const [suggestions, setSuggestions] = useState([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const searchTimeout = useRef(null);

  useEffect(() => {
    Promise.all([
      fetch(WORLD_ATLAS_URL).then((res) => res.json()),
      fetch(WORLD_NAMES_URL).then((res) => res.text()),
    ])
      .then(([topology, tsvText]) => {
        const geo = feature(topology, topology.objects.countries);
        const lines = tsvText.split(/\r?\n/).filter(Boolean);
        const nameMap = new Map();
        for (let i = 1; i < lines.length; i++) {
          const [id, name] = lines[i].split("\t");
          if (id && name) nameMap.set(id, name);
        }
        geo.features.forEach((f) => {
          f.properties = f.properties || {};
          f.properties.name = nameMap.get(f.id) || "Unknown Country";
        });
        setCountries(geo.features);
      })
      .catch((err) => console.error("Error loading world data:", err));

    const handleClickOutside = () => setShowSuggestions(false);
    document.addEventListener("click", handleClickOutside);
    return () => document.removeEventListener("click", handleClickOutside);
  }, []);

  useEffect(() => {
    if (mode === "globe" && globeRef.current) {
      globeRef.current.pointOfView({ altitude: 1.8 }, 2000);
    }
  }, [mode, countries]);

  const handleMapPick = useCallback(async ({ lat, lng, isSearch = false }) => {
    if (!lat || !lng) return;
    setErrorText("");

    const cacheKey = `${lat.toFixed(2)},${lng.toFixed(2)}`;
    const cached = cacheRef.current.get(cacheKey);
    if (cached) {
      setSelected({ lat, lng, isSearch, ...cached });
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setSelected({
      lat,
      lng,
      isSearch,
      placeName: "Resolving place...",
      localTime: "Resolving local time...",
      timeZone: "-",
    });

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const resolved = await resolveLocationFast(lat, lng, controller.signal);
      if (controller.signal.aborted) return;

      let upd = { lat, lng, isSearch, ...resolved, news: null };
      cacheRef.current.set(cacheKey, upd);
      setSelected(upd);

      
    } catch (error) {
      if (controller.signal.aborted) return;
      setSelected({
        lat,
        lng,
        isSearch,
        placeName: "Unknown place",
        localTime: "Unavailable",
        timeZone: "Unavailable",
      });
      setErrorText(error instanceof Error ? error.message : "Request failed");
    } finally {
      if (!controller.signal.aborted) {
        setIsLoading(false);
      }
    }
  }, []);

  const onSearchChange = (e) => {
    const val = e.target.value;
    setSearchQuery(val);
    if (searchTimeout.current) clearTimeout(searchTimeout.current);

    if (val.trim().length > 2) {
      searchTimeout.current = setTimeout(() => {
        fetch(
          `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(val)}&format=json&limit=5`,
        )
          .then((res) => res.json())
          .then((data) => {
            setSuggestions(data || []);
            setShowSuggestions(true);
          })
          .catch(() => setSuggestions([]));
      }, 400);
    } else {
      setSuggestions([]);
      setShowSuggestions(false);
    }
  };

  const executeSearch = (targetMatch) => {
    if (!targetMatch) return;

    const lat = parseFloat(targetMatch.lat);
    const lng = parseFloat(targetMatch.lon);

    if (mode === "globe" && globeRef.current) {
      globeRef.current.pointOfView({ lat, lng, altitude: 0.8 }, 1200);
    }

    handleMapPick({ lat, lng, isSearch: true });
    setSearchQuery(targetMatch.display_name.split(",")[0]);
    setShowSuggestions(false);
  };

  const handleSearchSubmit = async (e) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;

    if (suggestions.length > 0) {
      executeSearch(suggestions[0]);
    } else {
      setIsSearching(true);
      try {
        const res = await fetch(
          `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(searchQuery)}&format=json&limit=1`,
        );
        const data = await res.json();
        if (data && data.length > 0) {
          executeSearch(data[0]);
        } else {
          setErrorText("Location not found");
        }
      } catch (error) {
        setErrorText("Search failed");
      } finally {
        setIsSearching(false);
      }
    }
  };

  const markerData = useMemo(() => {
    if (!selected) return [];
    return [
      {
        lat: selected.lat,
        lng: selected.lng,
        size: selected.isSearch ? 1.8 : 1.5,
        color: selected.isSearch ? "#10b981" : "#ffffff",
        isSearch: selected.isSearch,
      },
    ];
  }, [selected]);

  const labelData = useMemo(() => {
    return countries
      .map((c) => {
        const centroid = geoCentroid(c);
        return {
          lat: centroid[1],
          lng: centroid[0],
          name: c.properties?.name,
        };
      })
      .filter((d) => d.name && d.name !== "Unknown Country");
  }, [countries]);

  if (isMobile) {
    return (
      <div
        className="page mobile-lockdown"
        style={{
          background: "#050505",
          width: "100vw",
          height: "100vh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          padding: "24px",
          textAlign: "center",
          color: "#fff",
        }}
      >
        <GlobeIcon
          size={64}
          style={{ color: "#10b981", marginBottom: "1.5rem" }}
        />
        <h2
          style={{ margin: "0 0 1rem", fontSize: "1.8rem", fontWeight: "600" }}
        >
          Desktop Required
        </h2>
        <p
          style={{
            color: "#a5b2cf",
            lineHeight: "1.6",
            fontSize: "1.05rem",
            maxWidth: "400px",
          }}
        >
          The interactive 3D WebGL engine and caching algorithms are
          resource-intensive.
        </p>
        <p
          style={{
            color: "#a5b2cf",
            lineHeight: "1.6",
            fontSize: "1.05rem",
            maxWidth: "400px",
          }}
        >
          This application is currently optimized strictly for PC monitors.
          Please visit from a wider desktop resolution to explore!
        </p>
      </div>
    );
  }

  return (
    <div
      className="page"
      style={{ background: "#000", width: "100vw", height: "100vh" }}
    >
      <div className="top-controls" onClick={(e) => e.stopPropagation()}>
        <div className="mode-toggle">
          <button
            type="button"
            className={mode === "globe" ? "active" : ""}
            onClick={() => setMode("globe")}
          >
            <GlobeIcon size={16} /> Globe
          </button>
          <button
            type="button"
            className={mode === "map" ? "active" : ""}
            onClick={() => setMode("map")}
          >
            <MapIcon size={16} /> Map
          </button>
        </div>

        <form className="search-form-wrapper" onSubmit={handleSearchSubmit}>
          <div className="search-form">
            <input
              type="text"
              className="search-input"
              placeholder="Search globally..."
              value={searchQuery}
              onChange={onSearchChange}
              onFocus={() => {
                if (suggestions.length > 0) setShowSuggestions(true);
              }}
            />
            <button type="submit" className="search-btn" disabled={isSearching}>
              <Search size={16} />
            </button>
          </div>

          {showSuggestions && suggestions.length > 0 && (
            <div className="suggestions-dropdown">
              {suggestions.map((s, idx) => (
                <div
                  key={idx}
                  className="suggestion-item"
                  onClick={() => executeSearch(s)}
                >
                  {s.display_name}
                </div>
              ))}
            </div>
          )}
        </form>
      </div>

      {mode === "globe" ? (
        <Globe
          ref={globeRef}
          backgroundColor="#050505"
          showAtmosphere={true}
          atmosphereColor="#3a228a"
          atmosphereAltitude={0.25}
          globeImageUrl="//unpkg.com/three-globe/example/img/earth-dark.jpg"
          polygonsData={countries}
          polygonCapColor={() => "rgba(255, 255, 255, 0.9)"}
          polygonSideColor={() => "rgba(255, 255, 255, 0.05)"}
          polygonStrokeColor={() => "#111"}
          polygonAltitude={0.01}
          labelsData={labelData}
          labelLat={(d) => d.lat}
          labelLng={(d) => d.lng}
          labelText={(d) => d.name}
          labelSize={1.1}
          labelDotRadius={0.3}
          labelColor={() => "rgba(255, 255, 255, 0.3)"}
          labelResolution={2}
          onGlobeClick={(click) =>
            handleMapPick({ lat: click.lat, lng: click.lng })
          }
          onPolygonClick={(polygon, event, { lat, lng }) =>
            handleMapPick({ lat, lng })
          }
          htmlElementsData={markerData}
          htmlLat={(d) => d.lat}
          htmlLng={(d) => d.lng}
          htmlAltitude={0.05}
          ringsData={markerData}
          ringLat={(d) => d.lat}
          ringLng={(d) => d.lng}
          ringColor={() => "#10b981"}
          ringMaxRadius={2}
          ringPropagationSpeed={1.5}
          ringRepeatPeriod={1000}
          htmlElement={(d) => {
            const el = document.createElement("div");
            el.className = "selection-pulse-wrapper";
            const ring = document.createElement("div");
            ring.className = "selection-pulse-ring";
            ring.style.borderColor = "#10b981";
            ring.style.boxShadow = "0 0 15px #10b981";
            el.appendChild(ring);
            return el;
          }}
        />
      ) : (
        <MapView
          countries={countries}
          selected={selected}
          onPick={handleMapPick}
          labelData={labelData}
        />
      )}

      {(isLoading || selected) && (
        <section className="data-card-floating">
          {isLoading ? (
            <p className="loading">Connecting satellite uplink...</p>
          ) : (
            <>
              <h2>{selected?.placeName}</h2>
              <p
                className="time"
                style={{ color: selected?.isSearch ? "#10b981" : "#fff" }}
              >
                {selected?.localTime}
              </p>
              <p className="zone">{selected?.timeZone}</p>
              <div className="coords">
                {selected?.lat.toFixed(4)}°, {selected?.lng.toFixed(4)}°
              </div>
              {errorText && <p className="error">{errorText}</p>}

              <NewsWidget placeName={selected?.placeName} />
            </>
          )}
        </section>
      )}
    </div>
  );
}

const MapView = ({ countries, selected, onPick, labelData }) => {
  const width = 1000;
  const height = 500;
  const [transform, setTransform] = useState({ x: 0, y: 0, k: 1 });
  const dragRef = useRef(null);
  const svgRef = useRef(null);

  const projection = useMemo(() => {
    const p = geoNaturalEarth1();
    if (countries && countries.length > 0) {
      const validFeats = countries.filter((c) => c && c.geometry);
      p.fitSize([width, height], {
        type: "FeatureCollection",
        features: validFeats,
      });
    }
    return p;
  }, [countries]);

  const path = useMemo(() => geoPath(projection), [projection]);

  const clamp = (val, min, max) => Math.max(min, Math.min(max, val));

  const handlePointerDown = (e) => {
    try {
      e.target.setPointerCapture(e.pointerId);
    } catch (err) {}
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      originX: transform.x,
      originY: transform.y,
      moved: false,
    };
  };

  const handlePointerMove = (e) => {
    if (!dragRef.current?.active) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;

    if (Math.abs(dx) + Math.abs(dy) > 3) {
      dragRef.current.moved = true;
    }

    const maxDragX = ((transform.k - 1) * width) / 2;
    const maxDragY = ((transform.k - 1) * height) / 2;

    const originX = dragRef.current.originX;
    const originY = dragRef.current.originY;

    setTransform((t) => ({
      ...t,
      x: clamp(originX + dx, -maxDragX, maxDragX),
      y: clamp(originY + dy, -maxDragY, maxDragY),
    }));
  };

  const handlePointerUp = (e) => {
    try {
      e.target.releasePointerCapture(e.pointerId);
    } catch (err) {}
    if (!dragRef.current?.moved) {
      handleClick(e);
    }
    dragRef.current = null;
  };

  const handleWheel = (e) => {
    // e.preventDefault(); // removed to fix passive event listener warning
    const zoomFactor = e.deltaY < 0 ? 1.1 : 0.9;
    setTransform((t) => {
      const nextK = clamp(t.k * zoomFactor, 1, 8);
      const maxDragX = ((nextK - 1) * width) / 2;
      const maxDragY = ((nextK - 1) * height) / 2;
      return {
        k: nextK,
        x: clamp(t.x, -maxDragX, maxDragX),
        y: clamp(t.y, -maxDragY, maxDragY),
      };
    });
  };

  const handleClick = (e) => {
    if (!svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const clickX = ((e.clientX - rect.left) / rect.width) * width;
    const clickY = ((e.clientY - rect.top) / rect.height) * height;

    const origX = (clickX - transform.x - width / 2) / transform.k + width / 2;
    const origY =
      (clickY - transform.y - height / 2) / transform.k + height / 2;

    const proj = projection.invert([origX, origY]);
    if (proj) {
      onPick({ lat: proj[1], lng: proj[0] });
    }
  };

  const selectedPoint = selected
    ? projection([selected.lng, selected.lat])
    : null;
  const markerColor = "#10b981";

  return (
    <div
      className="map-container"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onWheel={handleWheel}
      style={{
        width: "100%",
        height: "100%",
        background: "#080c16",
        cursor: dragRef.current?.active ? "grabbing" : "crosshair",
        touchAction: "none",
      }}
    >
      <svg
        viewBox={`0 0 ${width} ${height}`}
        ref={svgRef}
        style={{ width: "100%", height: "100%", display: "block" }}
      >
        <g transform={`translate(${transform.x} ${transform.y})`}>
          <g
            transform={`translate(${width / 2} ${height / 2}) scale(${transform.k}) translate(${-width / 2} ${-height / 2})`}
          >
            {countries.map((c, i) => (
              <path
                key={c.id || `country-${i}`}
                d={path(c) || ""}
                fill="#1a2333"
                stroke="#2d3a54"
                strokeWidth={0.5 / transform.k}
              />
            ))}

            {transform.k > 1.5 &&
              labelData &&
              labelData.map((lbl, i) => {
                const point = projection([lbl.lng, lbl.lat]);
                if (!point) return null;
                return (
                  <text
                    key={`lbl-${i}`}
                    x={point[0]}
                    y={point[1]}
                    fill="rgba(255,255,255,0.25)"
                    fontSize={4 / transform.k}
                    textAnchor="middle"
                    pointerEvents="none"
                  >
                    {lbl.name}
                  </text>
                );
              })}

            {selectedPoint && (
              <g
                transform={`translate(${selectedPoint[0]} ${selectedPoint[1]})`}
              >
                <circle r={3 / transform.k} fill={markerColor} />
                <circle
                  r={8 / transform.k}
                  fill="none"
                  stroke={markerColor}
                  strokeWidth={1.5 / transform.k}
                >
                  <animate
                    attributeName="r"
                    values={`${3 / transform.k};${14 / transform.k}`}
                    dur="2s"
                    repeatCount="indefinite"
                  />
                  <animate
                    attributeName="opacity"
                    values="1;0"
                    dur="2s"
                    repeatCount="indefinite"
                  />
                </circle>
              </g>
            )}
          </g>
        </g>
      </svg>
    </div>
  );
};

async function resolveLocationFast(lat, lng, signal) {
  const [placeName, timeData] = await Promise.all([
    withTimeout(reverseGeocodeFast(lat, lng, signal), 2200),
    withTimeout(getTimeAtCoordinatesFast(lat, lng, signal), 2200),
  ]).catch(async () => {
    const [fallbackPlace, fallbackTime] = await Promise.all([
      reverseGeocodeFallback(lat, lng, signal),
      getTimeFallback(lat, lng, signal),
    ]);
    return [fallbackPlace, fallbackTime];
  });
  return {
    placeName,
    localTime: timeData.localTime,
    timeZone: timeData.timeZone,
  };
}

async function reverseGeocodeFast(lat, lng, signal) {
  const endpoint = new URL(
    "https://api.bigdatacloud.net/data/reverse-geocode-client",
  );
  endpoint.searchParams.set("latitude", String(lat));
  endpoint.searchParams.set("longitude", String(lng));
  endpoint.searchParams.set("localityLanguage", "en");
  const response = await fetch(endpoint, { signal });
  if (!response.ok) throw new Error("Could not reverse geocode this location");
  const data = await response.json();
  const place =
    data.city || data.locality || data.principalSubdivision || "Unknown place";
  const country = data.countryName || "Unknown country";
  return `${place}, ${country}`;
}

async function reverseGeocodeFallback(lat, lng, signal) {
  const endpoint = new URL("https://nominatim.openstreetmap.org/reverse");
  endpoint.searchParams.set("format", "jsonv2");
  endpoint.searchParams.set("lat", String(lat));
  endpoint.searchParams.set("lon", String(lng));
  endpoint.searchParams.set("zoom", "10");
  endpoint.searchParams.set("addressdetails", "1");
  const response = await fetch(endpoint, {
    signal,
    headers: { "Accept-Language": "en" },
  });
  if (!response.ok) throw new Error("Could not reverse geocode this location");
  const data = await response.json();
  const address = data.address || {};
  const locality =
    address.city ||
    address.town ||
    address.village ||
    address.hamlet ||
    address.county ||
    address.state ||
    "Unknown place";
  return `${locality}, ${address.country || "Unknown country"}`;
}

async function getTimeAtCoordinatesFast(lat, lng, signal) {
  const endpoint = new URL("https://timeapi.io/api/TimeZone/coordinate");
  endpoint.searchParams.set("latitude", String(lat));
  endpoint.searchParams.set("longitude", String(lng));
  const tzRes = await fetch(endpoint, { signal });
  if (!tzRes.ok) throw new Error("Could not resolve local timezone");
  const tzData = await tzRes.json();
  const timeZone = tzData.timeZone || tzData.timeZoneId;
  if (!timeZone) throw new Error("Timezone not returned by provider");
  const localTime = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZone,
    timeZoneName: "short",
  }).format(new Date());
  return { localTime, timeZone };
}

async function getTimeFallback(lat, lng, signal) {
  const endpoint = new URL("https://api.open-meteo.com/v1/forecast");
  endpoint.searchParams.set("latitude", String(lat));
  endpoint.searchParams.set("longitude", String(lng));
  endpoint.searchParams.set("timezone", "auto");
  endpoint.searchParams.set("current", "temperature_2m");
  const response = await fetch(endpoint, { signal });
  if (!response.ok) throw new Error("Could not resolve local timezone");
  const data = await response.json();
  const timeZone = data.timezone;
  if (!timeZone) throw new Error("Timezone not returned by provider");
  const localTime = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZone,
    timeZoneName: "short",
  }).format(new Date());
  return { localTime, timeZone };
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      const id = window.setTimeout(() => {
        window.clearTimeout(id);
        reject(new Error("Request timed out"));
      }, ms);
    }),
  ]);
}

export default App;


