const dns = require("dns");

// Fix MongoDB Atlas DNS issue
dns.setServers(["8.8.8.8", "8.8.4.4"]);

const express = require("express");
const cors = require("cors");
const { MongoClient } = require("mongodb");
const { google } = require("googleapis");
const axios = require("axios");
const fs = require("fs");
const path = require("path");
require("dotenv").config();

const app = express();

app.use(cors());
app.use(express.json());
const youtubeActor = require("./actors/youtube/youtubeActor");



// ======================================================
// CONFIGURATION
// ======================================================

const PORT = process.env.PORT || 5000;

const client = new MongoClient(process.env.MONGODB_URI);

let db;
let youtubeAnalyticsCollection;
let youtubeScraperResultsCollection;


// ======================================================
// GOOGLE OAUTH CONFIGURATION
// ======================================================

const SCOPES = [
  "https://www.googleapis.com/auth/yt-analytics.readonly",
  "https://www.googleapis.com/auth/youtube.readonly"
];

const oauth2Client = new google.auth.OAuth2(
  process.env.YOUTUBE_CLIENT_ID,
  process.env.YOUTUBE_CLIENT_SECRET,
  process.env.YOUTUBE_REDIRECT_URI
);


// ======================================================
// TOKEN STORAGE
// ======================================================

const TOKEN_PATH = path.join(__dirname, "youtube_token.json");


function saveTokens(tokens) {
  try {
    fs.writeFileSync(
      TOKEN_PATH,
      JSON.stringify(tokens, null, 2)
    );

    console.log("YouTube OAuth tokens saved.");
  } catch (error) {
    console.error(
      "Failed to save OAuth tokens:",
      error.message
    );
  }
}


function loadTokens() {
  try {
    if (!fs.existsSync(TOKEN_PATH)) {
      return null;
    }

    const tokens = JSON.parse(
      fs.readFileSync(TOKEN_PATH, "utf8")
    );

    return tokens;

  } catch (error) {
    console.error(
      "Failed to load OAuth tokens:",
      error.message
    );

    return null;
  }
}


// Automatically save refreshed tokens
oauth2Client.on("tokens", (tokens) => {

  console.log("Google OAuth tokens refreshed.");

  const existingTokens = loadTokens() || {};

  saveTokens({
    ...existingTokens,
    ...tokens
  });
});


// ======================================================
// CHECK GOOGLE AUTHENTICATION
// ======================================================

function isAuthenticated() {

  const tokens = loadTokens();

  if (!tokens || !tokens.access_token) {
    return false;
  }

  oauth2Client.setCredentials(tokens);

  return true;
}


// ======================================================
// MONGODB CONNECTION
// ======================================================

async function connectDB() {

  try {

    await client.connect();

    db = client.db("social_listening");

    youtubeAnalyticsCollection =
      db.collection("youtube_analytics");

    youtubeScraperResultsCollection =
      db.collection("youtube_scraper_results");

    console.log("=================================");
    console.log("MongoDB connected successfully!");
    console.log("Database: social_listening");
    console.log("Collection: youtube_analytics");
    console.log("=================================");

  } catch (error) {

    console.error(
      "MongoDB connection failed:",
      error.message
    );

    process.exit(1);
  }
}


// ======================================================
// DASHBOARD API
// ======================================================

app.get("/api/dashboard", (req, res) => {

  res.json({
    mentions: 12540,
    engagement: 28450,
    positive: 62,
    neutral: 25,
    negative: 13
  });

});


// ======================================================
// GOOGLE LOGIN
// ======================================================

app.get("/auth/google", (req, res) => {

  const authUrl =
    oauth2Client.generateAuthUrl({

      access_type: "offline",

      prompt: "consent",

      scope: SCOPES

    });

  console.log("Opening Google OAuth login...");

  res.redirect(authUrl);

});


// ======================================================
// GOOGLE OAUTH CALLBACK
// ======================================================

app.get(
  "/auth/google/callback",
  async (req, res) => {

    try {

      const code = req.query.code;

      if (!code) {

        return res.status(400).send(
          "Google authorization code missing."
        );

      }


      console.log(
        "Google authorization code received."
      );


      const {
        tokens
      } = await oauth2Client.getToken(code);


      oauth2Client.setCredentials(tokens);


      // Save OAuth tokens
      const existingTokens =
        loadTokens() || {};


      saveTokens({
        ...existingTokens,
        ...tokens
      });


      console.log(
        "Google OAuth authentication successful!"
      );


      // Redirect to analytics endpoint
      res.redirect(
        "/api/youtube/analytics"
      );


    } catch (error) {

      console.error(
        "Google OAuth callback error:",
        error.response?.data ||
        error.message
      );


      res.status(500).send(
        "Google authentication failed."
      );

    }

  }
);


// ======================================================
// AUTH STATUS
// ======================================================

app.get("/auth/status", (req, res) => {

  const authenticated =
    isAuthenticated();

  res.json({
    authenticated
  });

});


// ======================================================
// YOUTUBE ANALYTICS API
// ======================================================

app.get(
  "/api/youtube/analytics",
  async (req, res) => {

    try {

      // ----------------------------------------------
      // Check OAuth
      // ----------------------------------------------

      if (!isAuthenticated()) {

        return res.status(401).json({

          authenticated: false,

          message:
            "Google authentication required.",

          loginUrl:
            "/auth/google"

        });

      }


      // ----------------------------------------------
      // Create YouTube Analytics client
      // ----------------------------------------------

      const youtubeAnalytics =
        google.youtubeAnalytics({
          version: "v2",
          auth: oauth2Client
        });


      // ----------------------------------------------
      // Create YouTube client
      // ----------------------------------------------

      const youtube =
        google.youtube({
          version: "v3",
          auth: oauth2Client
        });


      // ----------------------------------------------
      // Get authenticated user's channel
      // ----------------------------------------------

      const channelResponse =
        await youtube.channels.list({

          part: [
            "snippet",
            "statistics",
            "contentDetails"
          ],

          mine: true

        });


      if (
        !channelResponse.data.items ||
        channelResponse.data.items.length === 0
      ) {

        return res.status(404).json({

          error:
            "No YouTube channel found for this Google account."

        });

      }


      const channel =
        channelResponse.data.items[0];


      const channelData = {

        channelId:
          channel.id,

        channelName:
          channel.snippet?.title || "",

        description:
          channel.snippet?.description || "",

        publishedAt:
          channel.snippet?.publishedAt || "",

        thumbnail:
          channel.snippet?.thumbnails?.high?.url ||
          channel.snippet?.thumbnails?.default?.url ||
          "",

        subscribers:
          Number(
            channel.statistics?.subscriberCount || 0
          ),

        totalViews:
          Number(
            channel.statistics?.viewCount || 0
          ),

        totalVideos:
          Number(
            channel.statistics?.videoCount || 0
          ),

        updatedAt:
          new Date()

      };


      console.log(
        "Authenticated YouTube channel:",
        channelData.channelName
      );


      console.log(
        "Channel ID:",
        channelData.channelId
      );


      // =================================================
      // DATE RANGE
      // =================================================

      const today = new Date();


      // YouTube Analytics data is generally queried
      // through the previous day.
      const endDate = new Date(today);

      endDate.setDate(
                endDate.getDate() - 1
      );


      // Last 28 days
      const startDate = new Date(endDate);

      startDate.setDate(
        startDate.getDate() - 27
      );


      function formatDate(date) {

        return date
          .toISOString()
          .split("T")[0];

      }


      const startDateString =
        formatDate(startDate);


      const endDateString =
        formatDate(endDate);


      console.log(
        "Analytics date range:",
        startDateString,
        "to",
        endDateString
      );


      // =================================================
      // REAL YOUTUBE ANALYTICS API
      // =================================================

      const analyticsResponse =
        await youtubeAnalytics.reports.query({

          ids: "channel==MINE",

          startDate:
            startDateString,

          endDate:
            endDateString,

          metrics:
            [
              "views",
              "estimatedMinutesWatched",
              "averageViewDuration",
              "averageViewPercentage",
              "likes",
              "comments",
              "shares",
              "subscribersGained",
              "subscribersLost"
            ].join(",")

        });


      console.log(
        "YouTube Analytics API response received."
      );


      // =================================================
      // ANALYTICS RESULT
      // =================================================

      const columnHeaders =
        analyticsResponse.data.columnHeaders ||
        [];

      const rows =
        analyticsResponse.data.rows ||
        [];


      let analytics = {

        dateRange: {

          startDate:
            startDateString,

          endDate:
            endDateString

        },

        views: 0,

        watchTimeMinutes: 0,

        averageViewDuration: 0,

        averageViewPercentage: 0,

        likes: 0,

        comments: 0,

        shares: 0,

        subscribersGained: 0,

        subscribersLost: 0

      };


      // ----------------------------------------------
      // Read the returned Analytics row
      // ----------------------------------------------

      if (rows.length > 0) {

        const row = rows[0];


        columnHeaders.forEach(
          (header, index) => {

            const name =
              header.name;

            const value =
              Number(row[index] || 0);


            if (name === "views") {

              analytics.views =
                value;

            }


            if (
              name ===
              "estimatedMinutesWatched"
            ) {

              analytics.watchTimeMinutes =
                value;

            }


            if (
              name ===
              "averageViewDuration"
            ) {

              analytics.averageViewDuration =
                value;

            }


            if (
              name ===
              "averageViewPercentage"
            ) {

              analytics.averageViewPercentage =
                value;

            }


            if (name === "likes") {

              analytics.likes =
                value;

            }


            if (name === "comments") {

              analytics.comments =
                value;

            }


            if (name === "shares") {

              analytics.shares =
                value;

            }


            if (
              name ===
              "subscribersGained"
            ) {

              analytics.subscribersGained =
                value;

            }


            if (
              name ===
              "subscribersLost"
            ) {

              analytics.subscribersLost =
                value;

            }

          }
        );

      }


      // =================================================
      // DAILY ANALYTICS DATA
      // =================================================

      let dailyAnalytics = [];


      try {

        const dailyResponse =
          await youtubeAnalytics.reports.query({

            ids:
              "channel==MINE",

            startDate:
              startDateString,

            endDate:
              endDateString,

            dimensions:
              "day",

            metrics:
              [
                "views",
                "estimatedMinutesWatched",
                "averageViewDuration",
                "averageViewPercentage",
                "likes",
                "comments",
                "shares",
                "subscribersGained",
                "subscribersLost"
              ].join(","),

            sort:
              "day"

          });


        const headers =
          dailyResponse.data.columnHeaders ||
          [];

        const dailyRows =
          dailyResponse.data.rows ||
          [];


        dailyAnalytics =
          dailyRows.map((row) => {

            const item = {};


            headers.forEach(
              (header, index) => {

                item[header.name] =
                  row[index];

              }
            );


            return item;

          });


      } catch (dailyError) {

        console.error(
          "Daily Analytics request failed:",
          dailyError.response?.data ||
          dailyError.message
        );

      }


      // =================================================
      // FINAL DATA OBJECT
      // =================================================

      const youtubeAnalyticsData = {

        source:
          "YouTube Analytics API",

        accountType:
          "Authenticated YouTube Account",

        channel:
          channelData,

        analytics:
          analytics,

        dailyAnalytics:
          dailyAnalytics,

        updatedAt:
          new Date()

      };


      // =================================================
      // SAVE REAL ANALYTICS DATA TO MONGODB
      // =================================================

      if (!youtubeAnalyticsCollection) {

        console.error(
          "MongoDB collection unavailable."
        );

      } else {

        await youtubeAnalyticsCollection.updateOne(

          {
            "channel.channelId":
              channelData.channelId
          },

          {
            $set:
              youtubeAnalyticsData
          },

          {
            upsert: true
          }

        );


        console.log(
          "================================="
        );

        console.log(
          "REAL YouTube Analytics saved to MongoDB!"
        );

        console.log(
          "Channel:",
          channelData.channelName
        );

        console.log(
          "Views:",
          analytics.views
        );

        console.log(
          "Watch Time:",
          analytics.watchTimeMinutes
        );

        console.log(
          "Subscribers Gained:",
          analytics.subscribersGained
        );

        console.log(
          "================================="
        );

      }


      // =================================================
      // SEND TO WEBSITE UI
      // =================================================

      res.json(
        youtubeAnalyticsData
      );


    } catch (error) {

      console.error(
        "================================="
      );

      console.error(
        "YouTube Analytics API ERROR:"
      );

      console.error(
        error.response?.data ||
        error.message
      );

      console.error(
        "================================="
      );


      res.status(500).json({

        error:
          "Failed to fetch YouTube Analytics data.",

        details:
          error.response?.data ||
          error.message

      });

    }

  }
);


// ======================================================
// GET SAVED ANALYTICS FROM MONGODB
// ======================================================

app.get(
  "/api/youtube/analytics/saved",
  async (req, res) => {

    try {

      if (!youtubeAnalyticsCollection) {

        return res.status(500).json({

          error:
            "MongoDB collection unavailable."

        });

      }


      const data =
        await youtubeAnalyticsCollection
          .find({})
          .sort({
            updatedAt: -1
          })
          .limit(1)
          .toArray();


      if (data.length === 0) {

        return res.status(404).json({

          error:
            "No YouTube Analytics data found in MongoDB."

        });

      }


      res.json(data[0]);


    } catch (error) {

      console.error(
        "MongoDB retrieval error:",
        error.message
      );


      res.status(500).json({

        error:
          "Failed to retrieve saved YouTube Analytics."

      });

    }

  }
);


// ======================================================
// LOGOUT / REMOVE GOOGLE TOKEN
// ======================================================

app.get("/auth/logout", (req, res) => {

  try {

    if (fs.existsSync(TOKEN_PATH)) {

      fs.unlinkSync(TOKEN_PATH);

    }

    res.json({

      success: true,

      message:
        "YouTube OAuth token removed. Please authenticate again."

    });

  } catch (error) {

    res.status(500).json({

      error:
        "Failed to remove OAuth token."

    });

  }

});




// ======================================================
// YOUTUBE PUBLIC DATA SCRAPER (YouTube Data API v3)
// ======================================================

const YOUTUBE_API_BASE = "https://www.googleapis.com/youtube/v3";

function extractYouTubeVideoId(input) {
  try {
    const parsed = new URL(input);
    const host = parsed.hostname.toLowerCase();

    if (host === "youtu.be" || host === "www.youtu.be") {
      return parsed.pathname.split("/").filter(Boolean)[0] || null;
    }

    if (
      host === "youtube.com" ||
      host === "www.youtube.com" ||
      host === "m.youtube.com"
    ) {
      if (parsed.pathname === "/watch") {
        return parsed.searchParams.get("v");
      }

      const match = parsed.pathname.match(/^\/(?:shorts|embed|live)\/([^/?]+)/);
      return match ? match[1] : null;
    }

    return null;
  } catch {
    return null;
  }
}

async function getPublicYouTubeComments(videoId, limit, apiKey) {
  if (!limit) return [];

  try {
    const response = await axios.get(`${YOUTUBE_API_BASE}/commentThreads`, {
      params: {
        part: "snippet",
        videoId,
        maxResults: Math.min(limit, 100),
        order: "relevance",
        textFormat: "plainText",
        key: apiKey
      },
      timeout: 20000
    });

    return (response.data.items || []).map((item) => {
      const comment = item.snippet?.topLevelComment?.snippet || {};
      return {
        commentId: item.id,
        text: comment.textDisplay || comment.textOriginal || "",
        author: comment.authorDisplayName || "",
        publishedAt: comment.publishedAt || null,
        likeCount: Number(comment.likeCount || 0)
      };
    });
  } catch (error) {
    const reason = error.response?.data?.error?.errors?.[0]?.reason;

    // Comments may be disabled or unavailable for an individual video.
    if (reason === "commentsDisabled" || reason === "forbidden") {
      return [];
    }

    // Do not silently hide quota, key, or API errors.
    throw error;
  }
}

app.post("/api/scrapers/youtube/run", async (req, res) => {
  try {
    const apiKey = process.env.YOUTUBE_API_KEY;

    if (!apiKey) {
      return res.status(500).json({
        success: false,
        message: "YOUTUBE_API_KEY is missing from the backend .env file."
      });
    }

    if (!youtubeScraperResultsCollection) {
      return res.status(503).json({
        success: false,
        message: "MongoDB is not ready. Please try again."
      });
    }

    const {
      keyword,
      videoUrl,
      maxResults = 5,
      commentLimit = 20
    } = req.body || {};

    const safeKeyword = typeof keyword === "string" ? keyword.trim() : "";
    const safeVideoUrl = typeof videoUrl === "string" ? videoUrl.trim() : "";

    if (!safeKeyword && !safeVideoUrl) {
      return res.status(400).json({
        success: false,
        message: "Provide either a YouTube search keyword or a video URL."
      });
    }

    const videoCount = Math.min(Math.max(parseInt(maxResults, 10) || 5, 1), 10);
    const commentsPerVideo = Math.min(
      Math.max(parseInt(commentLimit, 10) || 0, 0),
      100
    );

    let videoIds = [];

    if (safeVideoUrl) {
      const videoId = extractYouTubeVideoId(safeVideoUrl);

      if (!videoId) {
        return res.status(400).json({
          success: false,
          message: "Invalid YouTube URL. Use a standard video, Shorts, or youtu.be URL."
        });
      }

      videoIds = [videoId];
    } else {
      const searchResponse = await axios.get(`${YOUTUBE_API_BASE}/search`, {
        params: {
          part: "snippet",
          q: safeKeyword,
          type: "video",
          maxResults: videoCount,
          order: "relevance",
          key: apiKey
        },
        timeout: 20000
      });

      videoIds = (searchResponse.data.items || [])
        .map((item) => item.id?.videoId)
        .filter(Boolean);
    }

    if (videoIds.length === 0) {
      return res.status(200).json({
        success: true,
        message: "No public videos were found for this search.",
        totalVideos: 0,
        totalComments: 0,
        data: []
      });
    }

    const detailsResponse = await axios.get(`${YOUTUBE_API_BASE}/videos`, {
      params: {
        part: "snippet,statistics,contentDetails",
        id: videoIds.join(","),
        key: apiKey
      },
      timeout: 20000
    });

    const videos = detailsResponse.data.items || [];
    const results = [];

    for (const video of videos) {
      const snippet = video.snippet || {};
      const statistics = video.statistics || {};
      const contentDetails = video.contentDetails || {};

      const comments = await getPublicYouTubeComments(
        video.id,
        commentsPerVideo,
        apiKey
      );

      results.push({
        platform: "YouTube",
        videoId: video.id,
        videoUrl: `https://www.youtube.com/watch?v=${video.id}`,
        title: snippet.title || "",
        description: snippet.description || "",
        channelId: snippet.channelId || "",
        channelName: snippet.channelTitle || "",
        publishedAt: snippet.publishedAt || null,
        thumbnail:
          snippet.thumbnails?.high?.url ||
          snippet.thumbnails?.medium?.url ||
          snippet.thumbnails?.default?.url ||
          "",
        tags: snippet.tags || [],
        categoryId: snippet.categoryId || "",
        duration: contentDetails.duration || "",
        views: Number(statistics.viewCount || 0),
        likes: Number(statistics.likeCount || 0),
        commentCount: Number(statistics.commentCount || 0),
        comments,
        extractedAt: new Date()
      });
    }

    if (results.length > 0) {
      await youtubeScraperResultsCollection.insertMany(results);
    }

    return res.status(200).json({
      success: true,
      message: "YouTube public data extracted and saved successfully.",
      totalVideos: results.length,
      totalComments: results.reduce((sum, video) => sum + video.comments.length, 0),
      database: "social_listening",
      collection: "youtube_scraper_results",
      data: results
    });
  } catch (error) {
    const apiError = error.response?.data?.error;
    const statusCode = error.response?.status || 500;

    console.error(
      "YouTube public scraper error:",
      apiError?.message || error.message
    );

    return res.status(statusCode).json({
      success: false,
      message: apiError?.message || "YouTube public data extraction failed.",
      reason: apiError?.errors?.[0]?.reason || error.code || "UNKNOWN_ERROR"
    });
  }
});


// ======================================================
// TWITTER (X) PUBLIC DATA EXTRACTION
// Using X API v2 + Axios + MongoDB
// ======================================================

app.get("/api/scrapers/twitter/run", async (req, res) => {

    try {

        console.log("=================================");
        console.log("Starting Twitter public data extraction...");
        console.log("=================================");

        // STEP 1: Get Bearer Token

        const bearerToken = process.env.X_BEARER_TOKEN;

        if (!bearerToken) {
            return res.status(500).json({
                success: false,
                message: "X_BEARER_TOKEN is missing from .env file."
            });
        }


        // STEP 2: Check MongoDB connection

        if (!db) {
            return res.status(503).json({
                success: false,
                message: "MongoDB is not connected."
            });
        }

        const twitterCollection =
            db.collection("twitter_scraper");


        // STEP 3: Get search keyword

        const keyword =
            typeof req.query.keyword === "string"
                ? req.query.keyword.trim()
                : "technology";

        if (!keyword) {
            return res.status(400).json({
                success: false,
                message: "Please provide a search keyword."
            });
        }


        // STEP 4: Request public tweets from X API

        const response = await axios.get(
            "https://api.x.com/2/tweets/search/recent",
            {

                headers: {
                    Authorization: `Bearer ${bearerToken}`
                },

                params: {

                    query: `${keyword} -is:retweet lang:en`,

                    max_results: 10,

                    "tweet.fields":
                        "created_at,public_metrics,author_id,lang",

                    expansions: "author_id",

                    "user.fields":
                        "username,name,profile_image_url"

                },

                timeout: 30000

            }
        );


        // STEP 5: Receive extracted tweets

        const tweets = response.data.data || [];

        const users =
            response.data.includes?.users || [];


        // Create user lookup

        const userMap = new Map(
            users.map(user => [user.id, user])
        );


        // STEP 6: Format Twitter data

        const results = tweets.map(tweet => {

            const user = userMap.get(tweet.author_id);

            const metrics = tweet.public_metrics || {};

            return {

                platform: "Twitter",

                tweetId: tweet.id,

                text: tweet.text,

                authorId: tweet.author_id,

                username: user?.username || "",

                authorName: user?.name || "",

                profileImage:
                    user?.profile_image_url || "",

                tweetUrl: user?.username
                    ? `https://x.com/${user.username}/status/${tweet.id}`
                    : `https://x.com/i/web/status/${tweet.id}`,

                createdAt:
                    tweet.created_at || null,

                language:
                    tweet.lang || "",

                engagement: {

                    likes:
                        Number(metrics.like_count || 0),

                    retweets:
                        Number(metrics.retweet_count || 0),

                    replies:
                        Number(metrics.reply_count || 0),

                    quotes:
                        Number(metrics.quote_count || 0)

                },

                extractedAt: new Date()

            };

        });


        // STEP 7: Save data to MongoDB

        if (results.length > 0) {

            await twitterCollection.insertMany(results);

        }


        // STEP 8: Log extraction details

        console.log("=================================");
        console.log("TWITTER EXTRACTION SUCCESSFUL");
        console.log("Keyword:", keyword);
        console.log("Total Tweets:", results.length);
        console.log("Database: social_listening");
        console.log("Collection: twitter_scraper");
        console.log("=================================");


        // STEP 9: Return extracted data

        return res.status(200).json({

            success: true,

            platform: "Twitter",

            message:
                results.length > 0
                    ? "Twitter public data extracted and saved successfully."
                    : "No public tweets found for this keyword.",

            keyword: keyword,

            totalExtracted: results.length,

            database: "social_listening",

            collection: "twitter_scraper",

            data: results

        });


    } catch (error) {

        console.error("=================================");

        console.error(
            "TWITTER EXTRACTION ERROR:"
        );

        console.error(
            error.response?.data || error.message
        );

        console.error("=================================");

        return res.status(
            error.response?.status || 500
        ).json({

            success: false,

            message:
                "Twitter public data extraction failed.",

            error:
                error.response?.data || error.message

        });

    }

});


// ======================================================
// TWITTER SAVED DATA API
// Retrieve extracted tweets from MongoDB
// ======================================================

app.get("/api/scrapers/twitter/saved", async (req, res) => {

    try {

        if (!db) {
            return res.status(503).json({
                success: false,
                message: "MongoDB is not connected."
            });
        }

        const twitterCollection =
            db.collection("twitter_scraper");

        const data = await twitterCollection
            .find({})
            .sort({ extractedAt: -1 })
            .limit(100)
            .toArray();

        return res.status(200).json({

            success: true,

            totalRecords: data.length,

            database: "social_listening",

            collection: "twitter_scraper",

            data: data

        });

    } catch (error) {

        console.error(
            "Twitter MongoDB retrieval error:",
            error.message
        );

        return res.status(500).json({

            success: false,

            message:
                "Failed to retrieve Twitter data.",

            error: error.message

        });

    }

});
// ======================================================
// ==========================================
// SEGMENTO - CUSTOM TWITTER ACTOR
// ==========================================

// ACTOR 1: RUN TWITTER SCRAPER
app.post("/api/actors/twitter/run", async (req, res) => {
    try {
        const { keyword, profileUrl, maxPosts, posts } = req.body;

        // Validate actor input
        if (!keyword && !profileUrl) {
            return res.status(400).json({
                success: false,
                message: "Please provide a keyword or profile URL."
            });
        }

        // Validate incoming dataset
        if (!Array.isArray(posts) || posts.length === 0) {
            return res.status(400).json({
                success: false,
                message: "No collected posts supplied. Connect an authorized data collector."
            });
        }

        // Limit the number of records
        const limit = Math.min(Number(maxPosts) || 50, 100);
        const selectedPosts = posts.slice(0, limit);

        // Prepare structured records
        const formattedPosts = selectedPosts.map(post => ({
            platform: "Twitter",
            keyword: keyword || null,
            profileUrl: profileUrl || null,

            postId: post.postId || null,
            username: post.username || null,
            postText: post.postText || "",
            postUrl: post.postUrl || null,

            publishedAt: post.publishedAt
                ? new Date(post.publishedAt)
                : null,

            likes: Number(post.likes) || 0,
            replies: Number(post.replies) || 0,
            reposts: Number(post.reposts) || 0,

            scrapedAt: new Date()
        }));

        // Save records in MongoDB
        const collection = db.collection("twitter_scraper");

        const result = await collection.insertMany(formattedPosts);

        // Return actor execution result
        res.json({
            success: true,
            actor: "Segmento Twitter Scraper",
            status: "SUCCEEDED",
            totalPosts: result.insertedCount,
            database: "social_listening",
            collection: "twitter_scraper",
            message: "Actor completed and records saved successfully."
        });

    } catch (error) {
        console.error("Twitter Actor Error:", error);

        res.status(500).json({
            success: false,
            actor: "Segmento Twitter Scraper",
            status: "FAILED",
            error: error.message
        });
    }
});


// ACTOR 2: VIEW SAVED DATASET
app.get("/api/actors/twitter/dataset", async (req, res) => {
    try {
        const collection = db.collection("twitter_scraper");

        const records = await collection
            .find({})
            .sort({ scrapedAt: -1 })
            .limit(100)
            .toArray();

        res.json({
            success: true,
            actor: "Segmento Twitter Scraper",
            totalRecords: records.length,
            dataset: records
        });

    } catch (error) {
        res.status(500).json({
            success: false,
            message: "Unable to retrieve Twitter dataset.",
            error: error.message
        });
    }
});


// ACTOR 3: CHECK ACTOR STATUS
app.get("/api/actors/twitter/status", (req, res) => {
    res.json({
        success: true,
        actorName: "Segmento Twitter Scraper",
        actorVersion: "1.0.0",
        status: "READY",
        features: [
            "Actor input configuration",
            "Structured data processing",
            "MongoDB storage",
            "Dataset retrieval"
        ]
    });
});
// ROOT
// ======================================================

app.get("/", (req, res) => {

  res.json({

    status:
      "Segmento backend running",

    database:
      db ? "connected" : "not connected",

    youtubeAnalytics:
      "YouTube Analytics API",

    authentication:
      isAuthenticated()

  });

});


// ======================================================
// START SERVER
// ======================================================

async function startServer() {

  await connectDB();

    app.use("/api/actors/youtube", youtubeActor(db));


  app.listen(
    PORT,
    "0.0.0.0",
    () => {

      console.log(
        "================================="
      );

      console.log(
        "Segmento backend started"
      );

      console.log(
        `Backend running on port ${PORT}`
      );

      console.log(
        "================================="
      );

      console.log(
        "Google OAuth:"
      );

      console.log(
        `http://localhost:${PORT}/auth/google`
      );

      console.log(
        "================================="
      );

    }
  );

}
startServer();

