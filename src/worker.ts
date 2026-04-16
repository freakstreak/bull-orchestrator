import { Worker } from "bullmq";
import { redisConnection } from "./config";


new Worker(
    "default",
    async (job) => {
        console.log("Processing job:", job.name, job.data);
        return { success: true };
    },
    { connection: redisConnection }
);