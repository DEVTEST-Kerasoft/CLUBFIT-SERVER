import { Schema, model } from 'mongoose'
export const EXPENSE_CATEGORIES = ['rent', 'electricity', 'equipment', 'salaries', 'maintenance', 'marketing', 'other']
const s = new Schema({
  gymId: { type: Schema.Types.ObjectId, ref: 'Gym', required: true, index: true },
  category: { type: String, enum: EXPENSE_CATEGORIES, required: true },
  amount: { type: Number, required: true, min: 0 },
  date: { type: Date, required: true, index: true },
  note: { type: String, default: '', trim: true },
}, { timestamps: true })
export default model('Expense', s)
