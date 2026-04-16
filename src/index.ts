import { queue } from "./queue";

async function main() {
    await queue.add("sample-job", {
        foo: "bar",
    });
}

main();