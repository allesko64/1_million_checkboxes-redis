import { config } from "dotenv"
config()
import http from "node:http"
import path from "node:path"
import fs from "node:fs/promises"

import { Server } from "socket.io"
import express from "express"
import { subscriber , publisher , redis } from "./redis-connection.js"

import { clerkMiddleware } from "@clerk/express"
import { verifyToken } from "@clerk/backend"
const CHECKBOX = 1000
const CHECKBOX_KEY = "checkbox-state-v3"
const RATE_LIMIT_WINDOW_MS = 5000



async function getUserIdFromToken(token) {
    if (!token) return null;
  
    try {
      const payload = await verifyToken(token, {
        secretKey: process.env.CLERK_SECRET_KEY,
      });
  
      // Clerk subject is user id (e.g. user_xxx)
      return payload?.sub ?? null;
    } catch (error) {
      return null;
    }
  }

async function main() {
    const app = express()
    const server = http.createServer(app)
    const PORT = process.env.PORT ?? 8000
    const publicDir = path.resolve("./public")
    const clerkPublishableKey = process.env.CLERK_PUBLISHABLE_KEY ?? ""
    
    app.use(express.json())
    app.use(express.urlencoded({ extended: true }))
    app.use(clerkMiddleware())
    const io = new Server()
    io.attach(server)

    //IO routes


    let checkboxState = new Array(CHECKBOX).fill(false)
    const existingState = await redis.get(CHECKBOX_KEY)
    if (existingState) {
        checkboxState = JSON.parse(existingState)
    } else {
        // Seed Redis if it's the first server ever
        await redis.set(CHECKBOX_KEY, JSON.stringify(checkboxState))
    }

    await subscriber.subscribe("checkbox:changed" )
    subscriber.on("message" , (channel , message) => {
        if(channel === "checkbox:changed"){
            const {index , checked} = JSON.parse(message);
            checkboxState[index]  = checked;
            io.emit('server:checkbox:changed',{index , checked});
        }
    });
        
    io.on("connection" , (socket) => {
    
        socket.on("client:checkbox:changed", async (data) => {
            try {
                const { index, checked, token } = data ?? {};
                const userId = await getUserIdFromToken(token);
                if (!userId) {
                    socket.emit("auth:error", { message: "Please sign in to tick boxes." });
                    return;
                }

                if (
                    !Number.isInteger(index) ||
                    index < 0 ||
                    index >= CHECKBOX ||
                    typeof checked !== "boolean"
                ) {
                    socket.emit("request:error", { message: "Invalid checkbox payload." });
                    return;
                }

                const limiterKey = `lastUpdateTime:${userId}`;
                const currentTime = Date.now();
                const lastUpdateTimeRaw = await redis.get(limiterKey);
                if (lastUpdateTimeRaw) {
                    const lastUpdateTime = Number.parseInt(lastUpdateTimeRaw, 10);
                    if (Number.isFinite(lastUpdateTime) && currentTime - lastUpdateTime < RATE_LIMIT_WINDOW_MS) {
                        socket.emit("rate:error", { message: "You are updating checkboxes too fast. Please slow down." });
                        return;
                    }
                }

                const existingState = await redis.get(CHECKBOX_KEY);
                if (existingState) {
                    const remoteData = JSON.parse(existingState);
                    remoteData[index] = checked;
                    await redis.set(CHECKBOX_KEY, JSON.stringify(remoteData));
                } else {
                    const seed = new Array(CHECKBOX).fill(false);
                    seed[index] = checked;
                    await redis.set(CHECKBOX_KEY, JSON.stringify(seed));
                }

                await publisher.publish(
                    "checkbox:changed",
                    JSON.stringify({ index, checked, userId })
                );
                await redis.set(limiterKey, String(currentTime));
                console.log("Checkbox updated by user", userId);
            } catch (error) {
                console.error("Failed to process checkbox toggle", error);
                socket.emit("server:error", { message: "Unable to update checkbox right now." });
            }
        });
    })




    //express routes
    const indexTemplatePath = path.join(publicDir, "index.html")
    const rawIndexHtml = await fs.readFile(indexTemplatePath, "utf8")
    const safeClerkPublishableKey = clerkPublishableKey
        .replaceAll("&", "&amp;")
        .replaceAll("\"", "&quot;")
        .replaceAll("<", "&lt;")
    const renderedIndexHtml = rawIndexHtml.replaceAll(
        "__CLERK_PUBLISHABLE_KEY__",
        safeClerkPublishableKey
    )

    app.get(["/", "/index.html"], (req, res) => {
        return res.type("html").send(renderedIndexHtml)
    })

    app.use(express.static(publicDir, { index: false }));
    app.get("/health" , (req , res) => {
        return res.json({health : true})
    })
    app.get("/checkboxes" , async(req , res) => {
        const existingState = await redis.get(CHECKBOX_KEY)
        if(existingState){
            const remoteData = JSON.parse(existingState)
            return res.json({checkboxes : remoteData})
        }
        return res.json({
            checkboxes : new Array(CHECKBOX).fill(false)
        })
        
    })
    server.listen(PORT  , () => {
        console.log(`The server is running on http://localhost:${PORT}`)
    })
}

main()
