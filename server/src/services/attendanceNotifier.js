const pool = require("../config/db");

const MIN_CLASSES_BEFORE_CHECKING = 9;
const INSUFFICIENT_MAX = 59;   // 0-59% -> insufficient
const NEAR_INSUFFICIENT_MAX = 65; // 60-65% -> near insufficient, 66%+ -> ok

function bandFor(percentage) {
  if (percentage <= INSUFFICIENT_MAX) return "insufficient";
  if (percentage <= NEAR_INSUFFICIENT_MAX) return "near_insufficient";
  return "ok";
}

/**
 * Recomputes attendance % for every student still active in this course
 * part (not dropped) and notifies only those whose BAND has changed
 * since last checked — so a student stuck at, say, 55% doesn't get the
 * same warning after every single subsequent class.
 *
 * Only runs once at least MIN_CLASSES_BEFORE_CHECKING non-extra classes
 * have been held for this part, per the 9-class rule.
 *
 * @param {number} offeringTeacherId identifies one teacher's part of one course offering
 */
async function checkAndNotifyBands(offeringTeacherId) {
  const offeringInfo = await pool.query(
    `SELECT co.department, c.course_code, c.title
     FROM course_offering_teachers cot
     JOIN course_offerings co ON co.id = cot.offering_id
     JOIN courses c ON c.id = co.course_id
     WHERE cot.id = $1`,
    [offeringTeacherId]
  );
  if (offeringInfo.rows.length === 0) return { checked: false, reason: "offering not found" };
  const { department, course_code, title } = offeringInfo.rows[0];

  const classCountResult = await pool.query(
    `SELECT count(*) AS classes_held
     FROM attendance_classes
     WHERE offering_teacher_id = $1 AND is_extra = FALSE`,
    [offeringTeacherId]
  );
  const classesHeld = Number(classCountResult.rows[0].classes_held);
  if (classesHeld < MIN_CLASSES_BEFORE_CHECKING) {
    return { checked: false, reason: `only ${classesHeld} classes held, need ${MIN_CLASSES_BEFORE_CHECKING}` };
  }

  // Students still active in this part: have at least one record here,
  // and have never been marked 'dropped' for it.
  const studentsResult = await pool.query(
    `SELECT ar.roll,
            count(*) FILTER (WHERE ar.status = 'present' AND ac.is_extra = FALSE) AS present_count
     FROM attendance_records ar
     JOIN attendance_classes ac ON ac.id = ar.class_id
     WHERE ac.offering_teacher_id = $1
       AND ar.roll NOT IN (
         SELECT roll FROM attendance_records ar2
         JOIN attendance_classes ac2 ON ac2.id = ar2.class_id
         WHERE ac2.offering_teacher_id = $1 AND ar2.status = 'dropped'
       )
     GROUP BY ar.roll`,
    [offeringTeacherId]
  );

  let notifiedCount = 0;

  for (const row of studentsResult.rows) {
    const percentage = (Number(row.present_count) / classesHeld) * 100;
    const band = bandFor(percentage);

    const logResult = await pool.query(
      `SELECT last_band FROM attendance_notification_log WHERE offering_teacher_id = $1 AND roll = $2`,
      [offeringTeacherId, row.roll]
    );
    const previousBand = logResult.rows[0]?.last_band;

    if (previousBand === band) continue; // no change, nothing to do

    await pool.query(
      `INSERT INTO attendance_notification_log (offering_teacher_id, roll, last_band, updated_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (offering_teacher_id, roll) DO UPDATE SET last_band = $3, updated_at = now()`,
      [offeringTeacherId, row.roll, band]
    );

    if (band === "ok") continue; // improved out of a warning band — no notification needed

    const userResult = await pool.query(
      `SELECT id FROM users WHERE role = 'student' AND roll = $1 AND department = $2`,
      [row.roll, department]
    );
    if (userResult.rows.length === 0) continue;

    const percentDisplay = percentage.toFixed(1);
    const title_ = band === "insufficient" ? "Insufficient attendance" : "Attendance warning";
    const body =
      band === "insufficient"
        ? `Your attendance in ${course_code}${title ? ` (${title})` : ""} is ${percentDisplay}%, below the 60% required to sit the exam.`
        : `Your attendance in ${course_code}${title ? ` (${title})` : ""} is ${percentDisplay}% — close to the 60% minimum required to sit the exam.`;

    await pool.query(
      `INSERT INTO notifications (user_id, title, body, kind) VALUES ($1, $2, $3, 'attendance')`,
      [userResult.rows[0].id, title_, body]
    );
    notifiedCount += 1;
  }

  return { checked: true, classesHeld, studentsEvaluated: studentsResult.rows.length, notifiedCount };
}

module.exports = { checkAndNotifyBands };