import React, { useState, useEffect } from 'react';

const CACHE_TTL_MS = 10 * 60 * 1000;
const STORAGE_KEY = "nomadpulse_news_cache_v1";
const MAX_CACHE_ENTRIES = 40;
const memoryCache = new Map();
const inFlightRequests = new Map();

function buildCacheKey(placeName, topic) {
  return `${placeName.toLowerCase()}::${topic.toLowerCase()}`;
}

function readPersistedCache() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function writePersistedCache(entriesObj) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entriesObj));
  } catch {
    // Ignore storage quota/read-only errors and keep memory cache working.
  }
}

function getCachedNews(cacheKey) {
  const now = Date.now();
  const mem = memoryCache.get(cacheKey);
  if (mem && mem.expiresAt > now) {
    return { data: mem.data, isStale: false };
  }

  const persisted = readPersistedCache();
  const hit = persisted[cacheKey];
  if (hit && hit.expiresAt > now && Array.isArray(hit.data)) {
    memoryCache.set(cacheKey, hit);
    return { data: hit.data, isStale: false };
  }

  // Serve stale data immediately and refresh in background.
  if (hit && Array.isArray(hit.data) && hit.data.length > 0) {
    memoryCache.set(cacheKey, hit);
    return { data: hit.data, isStale: true };
  }

  if (hit) {
    delete persisted[cacheKey];
    writePersistedCache(persisted);
  }

  return null;
}

function setCachedNews(cacheKey, data) {
  const entry = {
    data,
    expiresAt: Date.now() + CACHE_TTL_MS,
    savedAt: Date.now(),
  };

  memoryCache.set(cacheKey, entry);

  const persisted = readPersistedCache();
  persisted[cacheKey] = entry;

  const keys = Object.keys(persisted);
  if (keys.length > MAX_CACHE_ENTRIES) {
    keys
      .sort((a, b) => (persisted[b].savedAt || 0) - (persisted[a].savedAt || 0))
      .slice(MAX_CACHE_ENTRIES)
      .forEach((key) => delete persisted[key]);
  }

  writePersistedCache(persisted);
}

export function NewsWidget({ placeName }) {
  const [news, setNews] = useState(null);
  const [topic, setTopic] = useState('All');
  const [visibleCount, setVisibleCount] = useState(3);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const safePlaceName = typeof placeName === "string" ? placeName : "";
    if (
      !safePlaceName ||
      safePlaceName.includes("Resolving") ||
      safePlaceName.includes("Unknown")
    ) {
      return;
    }

    const cacheKey = buildCacheKey(safePlaceName, topic);
    const cachedNews = getCachedNews(cacheKey);
    if (cachedNews && !cachedNews.isStale) {
      setNews(cachedNews.data);
      setLoading(false);
      setVisibleCount(3);

      prefetchTopics(safePlaceName, topic);
      return;
    }

    if (cachedNews && cachedNews.isStale) {
      setNews(cachedNews.data);
      setLoading(true);
      setVisibleCount(3);
    }

    setLoading(true);
    setNews(null);
    setVisibleCount(3);

    fetchNews(safePlaceName, topic, cacheKey).then(data => {
      if (active) {
        setNews(data);
        setLoading(false);

        prefetchTopics(safePlaceName, topic);
      }
    });

    return () => {
      active = false;
    };
  }, [placeName, topic]);

  const topics = ['All', 'Business', 'Technology', 'Sports'];

  return (
    <div className="news-feed">
      <div className="news-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
        <h3 className="news-header" style={{ margin: 0 }}>Latest Reports</h3>
      </div>
      
      <div className="news-filters" style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem', flexWrap: 'wrap' }}>
        {topics.map(t => (
          <button 
            key={t} 
            onClick={() => setTopic(t)}
            style={{ 
              padding: '0.2rem 0.6rem', 
              borderRadius: '12px', 
              border: topic === t ? '1px solid #10b981' : '1px solid rgba(255,255,255,0.2)',
              background: topic === t ? 'rgba(16, 185, 129, 0.2)' : 'transparent',
              color: topic === t ? '#10b981' : '#ccc',
              fontSize: '0.75rem',
              cursor: 'pointer',
              transition: 'all 0.2s'
            }}>
            {t}
          </button>
        ))}
      </div>

      {loading || !news ? (
        <p className="loading pulse-text" style={{ margin: '0.2rem 0' }}>Gathering {topic !== 'All' ? topic.toLowerCase() : ''} dispatches...</p>
      ) : news && news.length > 0 ? (
        <>
          <div className="news-list">
            {news.slice(0, visibleCount).map((item, idx) => (
              <a key={idx} href={item.link} target="_blank" rel="noopener noreferrer" className="news-item flex-row" style={{ display: 'flex', gap: '1rem', alignItems: 'flex-start', textDecoration: 'none' }}>
                {item.thumbUrl ? (
                  <div style={{ flexShrink: 0, width: '48px', height: '48px', borderRadius: '8px', overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.1)' }}>
                    <img src={item.thumbUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} onError={(e) => e.target.style.display='none'} />
                  </div>
                ) : (
                  <div style={{ flexShrink: 0, width: '48px', height: '48px', borderRadius: '8px', backgroundColor: 'rgba(255,255,255,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.7rem', color: '#888' }}>News</div>
                )}
                <div style={{ flex: 1 }}>
                  <h4 style={{ margin: '0 0 0.3rem 0', color: '#fff', fontSize: '0.85rem', lineHeight: '1.3' }}>{item.title}</h4>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.7rem', color: 'var(--muted)' }}>
                    <span>{item.sourceDomain || 'Web'}</span>
                    <span>{new Date(item.pubDate).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
                  </div>
                </div>
              </a>
            ))}
          </div>
          {visibleCount < news.length && (
            <button 
              onClick={() => setVisibleCount(v => v + 3)}
              style={{ width: '100%', marginTop: '0.8rem', padding: '0.5rem', background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)', color: '#fff', borderRadius: '8px', cursor: 'pointer', fontSize: '0.8rem', transition: 'background 0.2s' }}
              onMouseOver={e => e.target.style.background = 'rgba(255,255,255,0.1)'}
              onMouseOut={e => e.target.style.background = 'rgba(255,255,255,0.05)'}
            >
              See More {topic !== 'All'? topic : 'News'}
            </button>
          )}
        </>
      ) : (
        <p style={{ color: 'var(--muted)', fontSize: '0.85rem' }}>No {topic !== 'All' ? topic.toLowerCase() : ''} reports found.</p>
      )}
    </div>
  );
}

function prefetchTopics(placeName, currentTopic) {
  const topics = ["All", "Business", "Technology", "Sports"];
  topics
    .filter((topic) => topic !== currentTopic)
    .forEach((topic) => {
      const cacheKey = buildCacheKey(placeName, topic);
      const cached = getCachedNews(cacheKey);
      if (cached && !cached.isStale) {
        return;
      }
      fetchNews(placeName, topic, cacheKey).catch(() => null);
    });
}

async function fetchNews(placeName, filterTopic = "All", cacheKeyOverride = "") {
  const cacheKey = cacheKeyOverride || buildCacheKey(placeName, filterTopic);
  if (inFlightRequests.has(cacheKey)) {
    return inFlightRequests.get(cacheKey);
  }

  const requestPromise = (async () => {
  try {
    const safePlace = placeName.split(",")[0].trim();
    const query = filterTopic !== "All" ? `${safePlace} ${filterTopic}` : safePlace;
    const serverNewsUrl = `/api/news?place=${encodeURIComponent(safePlace)}&topic=${encodeURIComponent(filterTopic)}`;
    const rssFeed = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`;

    let itemsInfo = [];

    const serverRes = await fetch(serverNewsUrl).catch(() => null);
    if (serverRes && serverRes.ok) {
      const serverData = await serverRes.json().catch(() => null);
      if (Array.isArray(serverData?.items)) {
        itemsInfo = serverData.items;
      }
    }

    if (!itemsInfo.length) {
      let res = await fetch(`https://api.allorigins.win/raw?url=${encodeURIComponent(rssFeed)}`).catch(() => null);
      if (res && res.ok) {
        const textData = await res.text();
        const parser = new DOMParser();
        const xmlDoc = parser.parseFromString(textData, "text/xml");

        const xmlItems = Array.from(xmlDoc.querySelectorAll("item"));

        itemsInfo = xmlItems.map((item) => {
          const title = item.querySelector("title")?.textContent || "Headline unavailable";
          const link = item.querySelector("link")?.textContent || "#";
          const pubDate = item.querySelector("pubDate")?.textContent || new Date().toISOString();

          let thumbUrl = null;
          let sourceDomain = "";
          const sourceEl = item.querySelector("source");
          if (sourceEl) {
            const sourceUrl = sourceEl.getAttribute("url");
            if (sourceUrl) {
              try {
                sourceDomain = new URL(sourceUrl).hostname.replace('www.', '');
                thumbUrl = `https://t0.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=${sourceUrl}&size=128`;
              } catch(e) {}
            }
          }

          return { title, link, pubDate, thumbUrl, sourceDomain };
        });
      }
    }

    if (!itemsInfo.length) {
       const gdeltQuery = filterTopic !== "All" ? `"${safePlace}" ${filterTopic} sourcelang:eng` : `"${safePlace}" sourcelang:eng`;
       const gdeltRes = await fetch(`https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(gdeltQuery)}&mode=artlist&maxrecords=10&format=json`).catch(() => null);
       if (gdeltRes && gdeltRes.ok) {
          try {
            const data = await gdeltRes.json();
            itemsInfo = (data.articles || []).map(art => ({
                title: art.title,
                link: art.url,
                pubDate: art.seendate ? `${art.seendate.substring(0, 4)}-${art.seendate.substring(4, 6)}-${art.seendate.substring(6, 8)}` : new Date().toISOString(),
                thumbUrl: art.socialimage || null,
                sourceDomain: art.domain || ""
            }));
          } catch(e){}
       }
    }

    itemsInfo.sort((a, b) => new Date(b.pubDate) - new Date(a.pubDate));
    setCachedNews(cacheKey, itemsInfo);

    return itemsInfo;
  } catch (e) {
    console.error("News fetch error:", e);
    return [];
  }
  })();

  inFlightRequests.set(cacheKey, requestPromise);
  try {
    return await requestPromise;
  } finally {
    inFlightRequests.delete(cacheKey);
  }
}
