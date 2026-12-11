import { afterEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "~/db";
import {
  categories,
  coupons,
  courses,
  lessonProgress,
  lessons,
  modules,
  purchases,
  refunds,
  teams,
  users,
  videoWatchEvents,
  CourseStatus,
  LessonProgressStatus,
  RefundStatus,
  UserRole,
} from "~/db/schema";
import { getRefundEligibility } from "~/lib/refund-eligibility";

// A fresh in-memory database with every migration applied, in place of the
// file-backed one in data.db.
vi.mock("~/db", async () => {
  const { default: Database } = await import("better-sqlite3");
  const { drizzle } = await import("drizzle-orm/better-sqlite3");
  const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
  const schema = await import("~/db/schema");

  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: "drizzle" });

  return { db, getSqlite: () => sqlite };
});

let fixtureCount = 0;

// Each test gets its own learner and course, so tests never share rows.
function createLearnerAndCourse(
  options: { price?: number; lessonCount?: number } = {}
) {
  fixtureCount += 1;
  const n = fixtureCount;

  const learner = db
    .insert(users)
    .values({
      name: `Learner ${n}`,
      email: `learner${n}@example.com`,
      role: UserRole.Student,
    })
    .returning()
    .get();
  const instructor = db
    .insert(users)
    .values({
      name: `Instructor ${n}`,
      email: `instructor${n}@example.com`,
      role: UserRole.Instructor,
    })
    .returning()
    .get();
  const category = db
    .insert(categories)
    .values({ name: `Category ${n}`, slug: `category-${n}` })
    .returning()
    .get();
  const course = db
    .insert(courses)
    .values({
      title: `Course ${n}`,
      slug: `course-${n}`,
      description: "A course",
      salesCopy: "Buy it",
      instructorId: instructor.id,
      categoryId: category.id,
      status: CourseStatus.Published,
      price: options.price ?? 10000,
    })
    .returning()
    .get();
  const courseModule = db
    .insert(modules)
    .values({ courseId: course.id, title: "Module", position: 1 })
    .returning()
    .get();

  const lessonIds: number[] = [];
  for (let i = 0; i < (options.lessonCount ?? 4); i++) {
    const lesson = db
      .insert(lessons)
      .values({
        moduleId: courseModule.id,
        title: `Lesson ${i + 1}`,
        position: i + 1,
      })
      .returning()
      .get();
    lessonIds.push(lesson.id);
  }

  return { learner, course, lessonIds };
}

function buy(
  userId: number,
  courseId: number,
  purchasedAt: Date,
  amountPaid = 10000,
  country: string | null = null
) {
  return db
    .insert(purchases)
    .values({
      userId,
      courseId,
      amountPaid,
      country,
      createdAt: purchasedAt.toISOString(),
    })
    .returning()
    .get();
}

// Dates are built in local time because the Refund Window is counted in the
// server's local calendar days.
const PURCHASED_AT = new Date(2026, 0, 1, 23, 0);

function setToday(when: Date) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(when);
}

afterEach(() => {
  vi.useRealTimers();
});

describe("getRefundEligibility", () => {
  it("offers a Refund of the amount paid on a fresh Purchase", () => {
    const { learner, course } = createLearnerAndCourse();
    const purchase = buy(learner.id, course.id, PURCHASED_AT, 7500);
    setToday(new Date(2026, 0, 2, 9, 0));

    expect(getRefundEligibility(learner.id, course.id)).toEqual({
      eligible: true,
      purchase,
      refundableAmount: 7500,
      lastDayOfRefundWindow: "2026-01-15",
    });
  });

  it("is ineligible without a Purchase", () => {
    const { learner, course } = createLearnerAndCourse();

    expect(getRefundEligibility(learner.id, course.id)).toEqual({
      eligible: false,
      reason: "no-purchase",
    });
  });

  describe("Refundable Amount", () => {
    it("is the amount paid, not the list price, after the price has changed", () => {
      const { learner, course } = createLearnerAndCourse({ price: 10000 });
      buy(learner.id, course.id, PURCHASED_AT, 10000);
      db.update(courses)
        .set({ price: 15000 })
        .where(eq(courses.id, course.id))
        .run();
      setToday(new Date(2026, 0, 2));

      const result = getRefundEligibility(learner.id, course.id);
      if (!result.eligible) throw new Error(`ineligible: ${result.reason}`);
      expect(result.refundableAmount).toBe(10000);
    });

    it("is the amount paid for a purchasing-power-priced Purchase", () => {
      const { learner, course } = createLearnerAndCourse({ price: 10000 });
      buy(learner.id, course.id, PURCHASED_AT, 3000, "IN");
      setToday(new Date(2026, 0, 2));

      const result = getRefundEligibility(learner.id, course.id);
      if (!result.eligible) throw new Error(`ineligible: ${result.reason}`);
      expect(result.refundableAmount).toBe(3000);
    });
  });

  describe("Refund Window", () => {
    it("still allows the last day of the window", () => {
      const { learner, course } = createLearnerAndCourse();
      buy(learner.id, course.id, PURCHASED_AT);
      setToday(new Date(2026, 0, 15, 23, 59));

      expect(getRefundEligibility(learner.id, course.id).eligible).toBe(true);
    });

    it("closes on the day after the last day", () => {
      const { learner, course } = createLearnerAndCourse();
      buy(learner.id, course.id, PURCHASED_AT);
      setToday(new Date(2026, 0, 16, 0, 0));

      expect(getRefundEligibility(learner.id, course.id)).toEqual({
        eligible: false,
        reason: "outside-refund-window",
      });
    });

    it("is closed before the purchase day", () => {
      const { learner, course } = createLearnerAndCourse();
      buy(learner.id, course.id, PURCHASED_AT);
      setToday(new Date(2025, 11, 31, 12, 0));

      expect(getRefundEligibility(learner.id, course.id)).toEqual({
        eligible: false,
        reason: "outside-refund-window",
      });
    });
  });

  describe("Watch Limit", () => {
    function watch(userId: number, lessonId: number, positionSeconds: number) {
      db.insert(videoWatchEvents)
        .values({ userId, lessonId, eventType: "progress", positionSeconds })
        .run();
    }

    it("allows a learner just under two hours of video", () => {
      const { learner, course, lessonIds } = createLearnerAndCourse();
      buy(learner.id, course.id, PURCHASED_AT);
      watch(learner.id, lessonIds[0], 3600);
      watch(learner.id, lessonIds[1], 3599);
      setToday(new Date(2026, 0, 2));

      expect(getRefundEligibility(learner.id, course.id).eligible).toBe(true);
    });

    it("blocks a learner who has watched two hours, counting the furthest point per lesson", () => {
      const { learner, course, lessonIds } = createLearnerAndCourse();
      buy(learner.id, course.id, PURCHASED_AT);
      watch(learner.id, lessonIds[0], 1000);
      watch(learner.id, lessonIds[0], 3600);
      watch(learner.id, lessonIds[1], 3600);
      setToday(new Date(2026, 0, 2));

      expect(getRefundEligibility(learner.id, course.id)).toEqual({
        eligible: false,
        reason: "over-watch-limit",
      });
    });
  });

  describe("Completion Limit", () => {
    function complete(userId: number, lessonId: number) {
      db.insert(lessonProgress)
        .values({ userId, lessonId, status: LessonProgressStatus.Completed })
        .run();
    }

    it("allows a learner under half the lessons completed", () => {
      const { learner, course, lessonIds } = createLearnerAndCourse({
        lessonCount: 4,
      });
      buy(learner.id, course.id, PURCHASED_AT);
      complete(learner.id, lessonIds[0]);
      setToday(new Date(2026, 0, 2));

      expect(getRefundEligibility(learner.id, course.id).eligible).toBe(true);
    });

    it("blocks a learner who has completed half the lessons", () => {
      const { learner, course, lessonIds } = createLearnerAndCourse({
        lessonCount: 4,
      });
      buy(learner.id, course.id, PURCHASED_AT);
      complete(learner.id, lessonIds[0]);
      complete(learner.id, lessonIds[1]);
      setToday(new Date(2026, 0, 2));

      expect(getRefundEligibility(learner.id, course.id)).toEqual({
        eligible: false,
        reason: "over-completion-limit",
      });
    });

    it("does not apply to a course with no lessons", () => {
      const { learner, course } = createLearnerAndCourse({ lessonCount: 0 });
      buy(learner.id, course.id, PURCHASED_AT);
      setToday(new Date(2026, 0, 2));

      expect(getRefundEligibility(learner.id, course.id).eligible).toBe(true);
    });
  });

  describe("Team Seat", () => {
    function createSeat(
      purchaseId: number,
      courseId: number,
      redeemedAt: string | null
    ) {
      const team = db.insert(teams).values({}).returning().get();
      db.insert(coupons)
        .values({
          teamId: team.id,
          courseId,
          purchaseId,
          code: `SEAT-${purchaseId}`,
          redeemedAt,
        })
        .run();
    }

    it("blocks a Purchase whose team seat has been claimed", () => {
      const { learner, course } = createLearnerAndCourse();
      const purchase = buy(learner.id, course.id, PURCHASED_AT);
      createSeat(
        purchase.id,
        course.id,
        new Date(2026, 0, 1, 23, 30).toISOString()
      );
      setToday(new Date(2026, 0, 2));

      expect(getRefundEligibility(learner.id, course.id)).toEqual({
        eligible: false,
        reason: "claimed-team-seat",
      });
    });

    it("allows a Purchase whose team seat is still unclaimed", () => {
      const { learner, course } = createLearnerAndCourse();
      const purchase = buy(learner.id, course.id, PURCHASED_AT);
      createSeat(purchase.id, course.id, null);
      setToday(new Date(2026, 0, 2));

      expect(getRefundEligibility(learner.id, course.id).eligible).toBe(true);
    });
  });

  describe("a Refund already Requested", () => {
    function requestRefund(purchaseId: number, status: RefundStatus) {
      db.insert(refunds)
        .values({ purchaseId, status, reason: "It was not for me." })
        .run();
    }

    it("blocks a second Refund while one is Requested", () => {
      const { learner, course } = createLearnerAndCourse();
      const purchase = buy(learner.id, course.id, PURCHASED_AT);
      requestRefund(purchase.id, RefundStatus.Requested);
      setToday(new Date(2026, 0, 2));

      expect(getRefundEligibility(learner.id, course.id)).toEqual({
        eligible: false,
        reason: "refund-already-requested",
      });
    });

    it("allows a new Refund after an earlier one was Declined", () => {
      const { learner, course } = createLearnerAndCourse();
      const purchase = buy(learner.id, course.id, PURCHASED_AT);
      requestRefund(purchase.id, RefundStatus.Declined);
      setToday(new Date(2026, 0, 2));

      expect(getRefundEligibility(learner.id, course.id).eligible).toBe(true);
    });
  });
});
