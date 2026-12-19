import { Schema, model } from 'mongoose'
import { formatHeading } from '../utils/textFormat.js'
import { calculateReadMinutes, totalWords } from '../utils/readTime.js'

/**
 * One piece of an article body. Staff build an article as an ordered list of blocks:
 *   text  — paragraphs (supports "## Heading", "- bullet" and **bold**)
 *   image — an uploaded file or an external link
 *   video — an uploaded file, or an external link (YouTube / Vimeo / a direct .mp4 etc.)
 */
const blockSchema = new Schema(
  {
    type:     { type: String, enum: ['text', 'image', 'video'], required: true },
    text:     { type: String, default: '' },
    url:      { type: String, default: '' },
    source:   { type: String, enum: ['upload', 'link'], default: 'link' },
    publicId: { type: String, default: '' },     // Cloudinary id for uploads (so the file can be deleted later)
    caption:  { type: String, default: '', trim: true },
    duration: { type: Number, default: 0 },      // seconds, uploaded videos only
  },
  { _id: false }
)

const articleSchema = new Schema(
  {
    gymId:    { type: Schema.Types.ObjectId, ref: 'Gym', required: true, index: true },
    title:    { type: String, required: true, trim: true, set: formatHeading },
    category: { type: String, enum: ['workout', 'diet'], required: true, index: true },
    summary:  { type: String, default: '', trim: true },

    // Cover image shown on the list and at the top of the article
    coverUrl:      { type: String, default: '' },
    coverSource:   { type: String, enum: ['upload', 'link'], default: 'link' },
    coverPublicId: { type: String, default: '' },

    blocks: { type: [blockSchema], default: [] },

    // Calculated on every save — see utils/readTime.js
    readMinutes: { type: Number, default: 1 },
    wordCount:   { type: Number, default: 0 },

    isPublished: { type: Boolean, default: true, index: true },
    publishedAt: { type: Date },
    authorId:    { type: Schema.Types.ObjectId, ref: 'User' },
    authorName:  { type: String, default: '' },
  },
  { timestamps: true }
)

articleSchema.index({ gymId: 1, isPublished: 1, publishedAt: -1 })

articleSchema.pre('save', function (next) {
  this.readMinutes = calculateReadMinutes({ summary: this.summary, blocks: this.blocks, coverUrl: this.coverUrl })
  this.wordCount   = totalWords(this.blocks, this.summary)
  if (this.isPublished && !this.publishedAt) this.publishedAt = new Date()
  next()
})

export default model('Article', articleSchema)
