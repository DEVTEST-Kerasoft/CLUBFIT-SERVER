/**
 * "Maintenance mode" flag, switched on for the few moments a database restore is running.
 * While it is on, app.js answers every API request with 503 (so nothing writes into a database
 * that is being replaced) and the scheduled jobs skip their run.
 */
let on = false
export const isMaintenance = () => on
export const setMaintenance = (v) => { on = !!v }
