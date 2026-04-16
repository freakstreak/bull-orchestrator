// tests/queue.test.ts
import { queue } from "../src/queue";

describe("Queue", () => {
    afterAll(async () => {
        await queue.close();       // close queue
    });

    it("should add a job to the queue", async () => {
        const job = await queue.add("test-job", { foo: "bar" });

        expect(job).toBeDefined();
        expect(job.name).toBe("test-job");
        expect(job.data.foo).toBe("bar");
    });
});