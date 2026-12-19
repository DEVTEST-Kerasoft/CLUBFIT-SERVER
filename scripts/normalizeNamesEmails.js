/**
 * One-off clean-up of EXISTING records so they match the rule new records now follow automatically:
 *   - people's names  → "First Middle Last" capitalisation   (members, emergency contacts, leads, staff, signed waivers)
 *   - email addresses → all lower case, no stray spaces        (members, leads, staff, member-app logins, gym reply-to / from)
 *   - names of things (headings) → every word capitalised      (membership / PT / diet / workout plans, equipment, exercises & categories,
 *                                                                workout-library videos, announcements, challenges, complaint subjects)
 *
 *   npm run normalize:names              → DRY RUN: lists what would change, writes nothing
 *   npm run normalize:names -- --apply   → makes the changes
 *
 * Safe to run more than once (a second run finds nothing to do). Take a database backup first if you like — it only
 * ever rewrites the name / email text, nothing else. A staff email that would collide with another account's after
 * lower-casing is reported and left alone instead of failing.
 */
import mongoose from 'mongoose'
import dotenv from 'dotenv'
import { formatPersonName, formatEmail, formatSenderEmail, formatHeading } from '../utils/textFormat.js'
import MembershipPlan from '../models/MembershipPlan.js'
import PTPlan from '../models/PTPlan.js'
import MemberPTPlan from '../models/MemberPTPlan.js'
import DietPlan from '../models/DietPlan.js'
import WorkoutPlan from '../models/WorkoutPlan.js'
import Equipment from '../models/Equipment.js'
import Exercise from '../models/Exercise.js'
import ExerciseCategory from '../models/ExerciseCategory.js'
import WorkoutLibrary from '../models/WorkoutLibrary.js'
import Announcement from '../models/Announcement.js'
import Challenge from '../models/Challenge.js'
import Complaint from '../models/Complaint.js'

dotenv.config()
const APPLY = process.argv.includes('--apply')

// collection → [{ path, fn }]  (dotted paths allowed)
const TARGETS = {
  members:       [{ path: 'name', fn: formatPersonName }, { path: 'emergencyContact.name', fn: formatPersonName }, { path: 'email', fn: formatEmail }],
  leads:         [{ path: 'name', fn: formatPersonName }, { path: 'email', fn: formatEmail }],
  users:         [{ path: 'name', fn: formatPersonName }, { path: 'email', fn: formatEmail }],
  memberauths:   [{ path: 'email', fn: formatEmail }],
  memberwaivers: [{ path: 'signedName', fn: formatPersonName }, { path: 'guardianName', fn: formatPersonName }],
  gyms:          [{ path: 'settings.emailFrom', fn: formatSenderEmail }, { path: 'settings.replyTo', fn: formatSenderEmail }],
}

// Names of things. Collection names come from the models themselves (no guessing how Mongoose pluralises them).
// Only the top-level name/title is touched — never the exercise or food names nested inside plans and logs.
const HEADINGS = [
  [MembershipPlan, 'name'], [PTPlan, 'name'], [MemberPTPlan, 'name'], [DietPlan, 'name'], [WorkoutPlan, 'name'],
  [Equipment, 'name'], [Exercise, 'name'], [ExerciseCategory, 'label'], [WorkoutLibrary, 'name'],
  [Announcement, 'title'], [Challenge, 'title'], [Complaint, 'subject'],
]
for (const [model, path] of HEADINGS) TARGETS[model.collection.name] = [{ path, fn: formatHeading }]

const get = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj)

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI
  if (!uri) throw new Error('MONGODB_URI is not set (check server/.env)')
  await mongoose.connect(uri)
  const db = mongoose.connection.db
  console.log(APPLY ? '\nAPPLYING changes…\n' : '\nDRY RUN — nothing will be written. Add --apply to make the changes.\n')

  let total = 0
  const skipped = []
  for (const [collName, fields] of Object.entries(TARGETS)) {
    const coll = db.collection(collName)
    let changed = 0
    for await (const doc of coll.find({})) {
      const $set = {}
      for (const { path, fn } of fields) {
        const before = get(doc, path)
        if (typeof before !== 'string') continue
        const after = fn(before)
        if (after !== before) $set[path] = after
      }
      if (!Object.keys($set).length) continue

      // A staff login email must stay unique within its gym.
      if ($set.email && collName === 'users') {
        const clash = await coll.findOne({ _id: { $ne: doc._id }, gymId: doc.gymId, email: $set.email })
        if (clash) { skipped.push(`users ${doc._id}: "${doc.email}" would collide with another account`); delete $set.email }
        if (!Object.keys($set).length) continue
      }

      changed++
      if (changed <= 8) console.log(`  ${collName}: ` + Object.entries($set).map(([k, v]) => `${k}: "${get(doc, k)}" → "${v}"`).join('  |  '))
      if (APPLY) await coll.updateOne({ _id: doc._id }, { $set })
    }
    if (changed > 8) console.log(`  …and ${changed - 8} more in ${collName}`)
    console.log(`${collName}: ${changed} record${changed === 1 ? '' : 's'} ${APPLY ? 'updated' : 'would change'}`)
    total += changed
  }
  skipped.forEach((s) => console.log('  skipped — ' + s))
  console.log(`\n${total} record${total === 1 ? '' : 's'} ${APPLY ? 'updated' : 'would change'}.${!APPLY && total ? ' Run again with --apply to do it.' : ''}`)
}

main().catch((e) => { console.error('\n✗ FAILED:', e.message); process.exitCode = 1 }).finally(() => mongoose.disconnect())
