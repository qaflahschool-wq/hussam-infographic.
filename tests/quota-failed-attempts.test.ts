import { beforeEach, describe, expect, it } from "vitest";
import { env } from "cloudflare:test";

describe("free lesson quota accounting", () => {
  beforeEach(async () => {
    await env.DB.prepare("DELETE FROM usage_logs WHERE subject_hash=?").bind("quota-test-subject").run();
  });

  it("does not count failed provider attempts toward the free lesson limit", async () => {
    const subject = "quota-test-subject";
    await env.DB.batch([
      env.DB.prepare("INSERT INTO usage_logs(id,subject_hash,device_hash,created_at,input_kind,status) VALUES(?,?,?,?,?,?)")
        .bind("failed-attempt", subject, "test-device", 100, "images", "failed"),
      env.DB.prepare("INSERT INTO usage_logs(id,subject_hash,device_hash,created_at,input_kind,status) VALUES(?,?,?,?,?,?)")
        .bind("successful-attempt", subject, "test-device", 101, "images", "success"),
    ]);
    const counted = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM usage_logs WHERE subject_hash=? AND created_at>=? AND status!='failed'"
    ).bind(subject, 0).first<{ n: number }>();
    expect(counted?.n).toBe(1);
  });
});
