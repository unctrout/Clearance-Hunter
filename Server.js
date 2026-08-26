const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const { URL } = require("url");

const PORT = process.env.PORT || 3000;
const SERPAPI_KEY = process.env.SERPAPI_KEY;

function sendJson(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  });
  res.end(JSON.stringify(data));
}

function runSerpApi(query, location) {
  return new Promise((resolve, reject) => {
    const params = new URLSearchParams({
      engine: "google_shopping",
      q: query,
      location: location || "Asheville, North Carolina, United States",
      gl: "us",
      hl: "en",
      api_key: SERPAPI_KEY
    });

    const url = `https://serpapi.com/search.json?${params.toString()}`;

    https.get(url, response => {
      let body = "";

      response.on("data", chunk => {
        body += chunk;
      });

      response.on("end", () => {
        try {
          const data = JSON.parse(body);

          if (data.error) {
            reject(new Error(data.error));
            return;
          }

          resolve(data.shopping_results || []);
        } catch (error) {
          reject(error);
        }
      });
    }).on("error", reject);
  });
}

function cleanStoreName(source = "") {
  const name = source.toLowerCase();

  if (name.includes("lowe")) return "Lowe's";
  if (name.includes("home depot")) return "Home Depot";

  return source || "Unknown Store";
}

function normalizeResult(item) {
  const price =
    typeof item.extracted_price === "number"
      ? item.extracted_price
      : null;

  const oldPrice =
    typeof item.extracted_old_price === "number"
      ? item.extracted_old_price
      : null;

  let discountPercent = null;
  let savings = null;

  if (
    price !== null &&
    oldPrice !== null &&
    oldPrice > price
  ) {
    savings = oldPrice - price;

    discountPercent = Math.round(
      ((oldPrice - price) / oldPrice) * 100
    );
  }

  const extreme =
    price !== null &&
    (
      price <= 0.05 ||
      price < 5 ||
      (discountPercent !== null && discountPercent >= 90)
    );

  return {
    title: item.title || "Product",
    store: cleanStoreName(item.source || item.seller || ""),
    price,
    priceText: item.price || "",
    oldPrice,
    oldPriceText: item.old_price || "",
    savings,
    discountPercent,
    extreme,
    image: item.thumbnail || "",
    rating: item.rating || null,
    reviews: item.reviews || null,
    delivery: item.delivery || "",
    link: item.product_link || item.link || "",
    position: item.position || null
  };
}

function isTargetStore(item, store) {
  const source = `${item.source || ""} ${item.seller || ""}`.toLowerCase();

  if (store === "Lowe's") {
    return source.includes("lowe");
  }

  if (store === "Home Depot") {
    return source.includes("home depot");
  }

  return (
    source.includes("lowe") ||
    source.includes("home depot")
  );
}

async function searchRetailer(term, retailer, location) {
  let query = term || "clearance";

  if (retailer === "Lowe's") {
    query += " Lowe's clearance";
  }

  if (retailer === "Home Depot") {
    query += " Home Depot clearance";
  }

  const raw = await runSerpApi(query, location);

  return raw
    .filter(item => isTargetStore(item, retailer))
    .map(normalizeResult);
}

async function getDeals(term, store, location) {
  let results = [];

  if (store === "Lowe's") {
    results = await searchRetailer(term, "Lowe's", location);
  } else if (store === "Home Depot") {
    results = await searchRetailer(term, "Home Depot", location);
  } else {
    const [lowes, homeDepot] = await Promise.all([
      searchRetailer(term, "Lowe's", location),
      searchRetailer(term, "Home Depot", location)
    ]);

    results = [...lowes, ...homeDepot];
  }

  const seen = new Set();

  results = results.filter(item => {
    const key =
      `${item.store}|${item.title}|${item.price}`;

    if (seen.has(key)) return false;

    seen.add(key);
    return true;
  });

  results.sort((a, b) => {
    if (a.discountPercent !== null && b.discountPercent !== null) {
      if (b.discountPercent !== a.discountPercent) {
        return b.discountPercent - a.discountPercent;
      }
    }

    if (a.extreme !== b.extreme) {
      return a.extreme ? -1 : 1;
    }

    if (a.price === null) return 1;
    if (b.price === null) return -1;

    return a.price - b.price;
  });

  return results.slice(0, 20);
}

const server = http.createServer(async (req, res) => {
  const requestUrl = new URL(
    req.url,
    `http://${req.headers.host}`
  );

  if (requestUrl.pathname === "/api/search") {
    if (!SERPAPI_KEY) {
      return sendJson(res, 500, {
        error: "SERPAPI_KEY has not been configured in Render."
      });
    }

    const term =
      requestUrl.searchParams.get("q") || "";

    const store =
      requestUrl.searchParams.get("store") || "All Stores";

    const location =
      requestUrl.searchParams.get("location") ||
      "Asheville, North Carolina, United States";

    try {
      const deals = await getDeals(
        term,
        store,
        location
      );

      return sendJson(res, 200, {
        results: deals,
        count: deals.length,
        scannedAt: new Date().toISOString(),
        notice:
          "Results come from publicly visible shopping data. Store-only penny and 2-cent markdowns may not appear online and should always be verified in store."
      });
    } catch (error) {
      return sendJson(res, 500, {
        error: error.message
      });
    }
  }

  let filePath =
    requestUrl.pathname === "/"
      ? path.join(__dirname, "public", "index.html")
      : path.join(
          __dirname,
          "public",
          decodeURIComponent(requestUrl.pathname)
        );

  const publicDir =
    path.join(__dirname, "public");

  const normalized =
    path.normalize(filePath);

  if (!normalized.startsWith(publicDir)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }

  fs.readFile(normalized, (error, content) => {
    if (error) {
      res.writeHead(404);
      return res.end("Not found");
    }

    const extension =
      path.extname(normalized).toLowerCase();

    const contentTypes = {
      ".html": "text/html; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".js": "text/javascript; charset=utf-8",
      ".json": "application/json"
    };

    res.writeHead(200, {
      "Content-Type":
        contentTypes[extension] ||
        "application/octet-stream"
    });

    res.end(content);
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(
    `Clearance Hunter running on port ${PORT}`
  );
});
