const express = require("express");

module.exports = function (db) {
    const router = express.Router();

    const collection = db.collection("youtube_scraper_results");

    // RUN YOUTUBE ACTOR
    router.post("/run", async (req, res) => {
        try {
            const {
                keyword,
                videoUrl,
                maxResults = 5,
                commentLimit = 20
            } = req.body;

            const response = await fetch(
                `http://127.0.0.1:${process.env.PORT || 5000}/api/scrapers/youtube/run`,
                {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json"
                    },
                    body: JSON.stringify({
                        keyword,
                        videoUrl,
                        maxResults,
                        commentLimit
                    })
                }
            );

            const result = await response.json();

            if (!response.ok || !result.success) {
                return res.status(response.status).json(result);
            }

            return res.json({
                success: true,
                actor: "Segmento YouTube Actor",
                status: "SUCCEEDED",
                totalVideos: result.totalVideos,
                totalComments: result.totalComments,
                dataset: result.data
            });

        } catch (error) {
            return res.status(500).json({
                success: false,
                actor: "Segmento YouTube Actor",
                status: "FAILED",
                message: error.message
            });
        }
    });

    // VIEW DATASET
    router.get("/dataset", async (req, res) => {
        try {
            const records = await collection
                .find({})
                .sort({ extractedAt: -1 })
                .limit(100)
                .toArray();

            return res.json({
                success: true,
                actor: "Segmento YouTube Actor",
                totalRecords: records.length,
                dataset: records
            });

        } catch (error) {
            return res.status(500).json({
                success: false,
                message: error.message
            });
        }
    });

    // CHECK STATUS
    router.get("/status", (req, res) => {
        return res.json({
            success: true,
            actorName: "Segmento YouTube Actor",
            actorVersion: "1.0.0",
            status: "READY",
            platform: "YouTube",
            features: [
                "Keyword-based extraction",
                "Video URL extraction",
                "Public video details",
                "Public comments where available",
                "MongoDB storage",
                "Dataset retrieval"
            ]
        });
    });

    return router;
};
