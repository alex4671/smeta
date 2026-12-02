/**
 * Findings this codebase has reviewed and deliberately kept. Every entry is
 * scoped to the files and rule it covers, and records why the pattern is the
 * intended one rather than a defect.
 *
 * @type {import("react-doctor").ReactDoctorConfig}
 */
export default {
  ignore: {
    overrides: [
      {
        // A renewal claims, charges and releases one row before touching the
        // next. The order is the safety property, not a missed concurrency
        // win: the overlapping-pass test (billing-renewal-attempt-flow) pins
        // that a second pass can take a row this one has not claimed yet.
        files: ["app/lib/billing/renewals.server.ts"],
        rules: ["react-doctor/async-await-in-loop"],
      },
      {
        // These assertions check that loader data survives JSON serialisation
        // (the route transport). They are not deep clones, and structuredClone
        // would not exercise the same contract.
        files: ["tests/**/*.test.ts"],
        rules: ["react-doctor/no-json-parse-stringify-clone"],
      },
    ],
  },
};
