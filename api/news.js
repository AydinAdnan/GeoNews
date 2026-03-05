module.exports = async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const place = String(req.query.place || "").trim();
  const topic = String(req.query.topic || "All").trim();

  if (!place) {
    return res.status(400).json({ error: "Missing place" });
  }

  const apiKey = process.env.GNEWS_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: "Missing server API key" });
  }

  const query = topic !== "All" ? `${place} ${topic}` : place;
  const gnewsUrl = `https://gnews.io/api/v4/search?q=${encodeURIComponent(query)}&lang=en&max=10&sortby=publishedAt&apikey=${encodeURIComponent(apiKey)}`;

  try {
    const response = await fetch(gnewsUrl);
    if (!response.ok) {
      const body = await response.text();
      return res.status(response.status).json({ error: "GNews request failed", details: body.slice(0, 200) });
    }

    const data = await response.json();
    const articles = Array.isArray(data?.articles) ? data.articles : [];

    const normalized = articles.map((article) => {
      const sourceUrl = article?.source?.url || "";
      let sourceDomain = article?.source?.name || "";
      if (!sourceDomain && sourceUrl) {
        try {
          sourceDomain = new URL(sourceUrl).hostname.replace("www.", "");
        } catch {
          sourceDomain = "";
        }
      }

      return {
        title: article?.title || "Headline unavailable",
        link: article?.url || "#",
        pubDate: article?.publishedAt || new Date().toISOString(),
        thumbUrl: article?.image || null,
        sourceDomain,
      };
    });

    return res.status(200).json({ items: normalized });
  } catch (error) {
    return res.status(500).json({ error: "Unexpected server error" });
  }
};
