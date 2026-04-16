import { Queue } from "bullmq"
import { redisConnection } from "./config"

export const queue = new Queue("default", {
    connection: redisConnection
})