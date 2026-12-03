import { expect, test } from "bun:test";
import { evmFeeRoomProblem } from "./fee-room";
test("selling every native coin is refused before either side pays", () => {
  expect(evmFeeRoomProblem(70, 70, true, 0.001, "ZCU")).not.toBeNull();
  expect(evmFeeRoomProblem(70.001, 70, true, 0.001, "ZCU")).toBeNull();
});
test("token sends require a readable balance covering the full fee", () => {
  expect(evmFeeRoomProblem(0.0001, 70, false, 0.001, "ETH")).not.toBeNull();
  expect(evmFeeRoomProblem(0.001, 70, false, 0.001, "ETH")).toBeNull();
  expect(evmFeeRoomProblem(null, 70, false, 0.001, "ETH")).not.toBeNull();
  expect(evmFeeRoomProblem(1, 70, false, null, "ETH")).not.toBeNull();
});