import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  lookupJmaTravelTime, tableFromJSON, waveRadiusKmForElapsedSec,
} from "../src/engines/jmaTravelTime";

// 予報円の半径(走時表の逆引き)。偽の走時表は shakeTestWaveform.test.ts の
// 走時テストと同じもの: 深さ0では P=震央距離/10秒、S=震央距離*0.18秒、
// 深さ100kmでは P=10+震央距離/10秒。
const fake = tableFromJSON({
  distances: [0, 200], depths: [0, 100],
  pTimesSec: [0, 20, 10, 30], sTimesSec: [0, 36, 18, 54],
});

test("予報円半径: 経過秒から震央距離を逆引きする(P/S・深さ)", () => {
  assert.ok(Math.abs(waveRadiusKmForElapsedSec(fake, 0, 8.2, "p")! - 82) < 0.01);
  assert.ok(Math.abs(waveRadiusKmForElapsedSec(fake, 0, 18, "s")! - 100) < 0.01);
  // 深さ100kmでは地表到達まで10秒かかる: 5秒後はまだ円なし、15秒後は50km
  assert.equal(waveRadiusKmForElapsedSec(fake, 100, 5, "p"), 0);
  assert.ok(Math.abs(waveRadiusKmForElapsedSec(fake, 100, 15, "p")! - 50) < 0.01);
  // 発生前・発生直後は0、表の最大震央距離で頭打ち
  assert.equal(waveRadiusKmForElapsedSec(fake, 0, 0, "p"), 0);
  assert.equal(waveRadiusKmForElapsedSec(fake, 0, -3, "s"), 0);
  assert.equal(waveRadiusKmForElapsedSec(fake, 0, 1000, "p"), 200);
  // 表が無ければnull(呼び出し側で定速にフォールバック)
  assert.equal(waveRadiusKmForElapsedSec(null, 10, 30, "p"), null);
});

test("予報円半径: 実物のJMA2001走時表で、定速円より遠方・深発で先行する", () => {
  const table = tableFromJSON(JSON.parse(
    readFileSync(new URL("../public/jma-travel-time.json", import.meta.url), "utf8"),
  ));
  // 深さ70km・30秒後(2026-12-17 奄美大島近海 M3.8 のEEWで円の遅れに気付いた条件)。
  // 定速(P6.0/S3.5km/s)の円はP166km/S78kmで、走時表ではP約204km/S約99km。
  const p = waveRadiusKmForElapsedSec(table, 70, 30, "p")!;
  const s = waveRadiusKmForElapsedSec(table, 70, 30, "s")!;
  assert.ok(Math.abs(p - 204) < 2, `P波半径: ${p}`);
  assert.ok(Math.abs(s - 99) < 2, `S波半径: ${s}`);
  // 逆引きの整合: 半径の位置の走時は経過秒と一致する
  assert.ok(Math.abs(lookupJmaTravelTime(table, p, 70)!.pTimeSec - 30) < 0.05);
  assert.ok(Math.abs(lookupJmaTravelTime(table, s, 70)!.sTimeSec! - 30) < 0.05);
  // 深さ70kmではS波が地表に届くまで約17秒かかるため、15秒後はまだ円なし
  assert.equal(waveRadiusKmForElapsedSec(table, 70, 15, "s"), 0);
});
