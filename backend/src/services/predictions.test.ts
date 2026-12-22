import assert from "node:assert/strict";
import { bucketIndex, scorePredictionPoints } from "./predictions";

assert.equal(bucketIndex("0-5"),0);
assert.equal(bucketIndex("6-10"),1);
assert.equal(bucketIndex("11+"),2);
assert.equal(scorePredictionPoints("0-5","0-5"),10);
assert.equal(scorePredictionPoints("6-10","6-10"),10);
assert.equal(scorePredictionPoints("11+","11+"),10);
assert.equal(scorePredictionPoints("0-5","6-10"),3);
assert.equal(scorePredictionPoints("6-10","0-5"),3);
assert.equal(scorePredictionPoints("6-10","11+"),3);
assert.equal(scorePredictionPoints("11+","6-10"),3);
assert.equal(scorePredictionPoints("0-5","11+"),0);
assert.equal(scorePredictionPoints("11+","0-5"),0);

console.log("PASS prediction bucket and scoring unit tests");
