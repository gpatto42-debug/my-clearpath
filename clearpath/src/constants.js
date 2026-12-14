'use strict';

const CATEGORIES = [
  { key: 'medical', label: 'Medical', blurb: 'Hospital, clinic, or ambulance balances' },
  { key: 'utility', label: 'Utilities', blurb: 'Past-due power, water, or heating' },
  { key: 'rent', label: 'Housing', blurb: 'Rent or eviction-prevention balance' },
  { key: 'auto', label: 'Vehicle', blurb: 'Auto loan or repair debt' },
  { key: 'student', label: 'Student loans', blurb: 'Federal or private student debt' },
  { key: 'credit_card', label: 'Credit card', blurb: 'Past-due card balance' },
  { key: 'other', label: 'Other', blurb: 'Another verified consumer debt' },
];

const CREDITOR_TYPES = [
  { key: 'hospital', label: 'Hospital or health system' },
  { key: 'clinic', label: 'Clinic or ambulance service' },
  { key: 'utility', label: 'Utility company' },
  { key: 'landlord', label: 'Landlord or property manager' },
  { key: 'lender', label: 'Bank or lender' },
  { key: 'servicer', label: 'Loan servicer' },
  { key: 'other', label: 'Other creditor' },
];

const STATES = [
  ['AL', 'Alabama'], ['AK', 'Alaska'], ['AZ', 'Arizona'], ['AR', 'Arkansas'],
  ['CA', 'California'], ['CO', 'Colorado'], ['CT', 'Connecticut'], ['DE', 'Delaware'],
  ['DC', 'District of Columbia'], ['FL', 'Florida'], ['GA', 'Georgia'], ['HI', 'Hawaii'],
  ['ID', 'Idaho'], ['IL', 'Illinois'], ['IN', 'Indiana'], ['IA', 'Iowa'],
  ['KS', 'Kansas'], ['KY', 'Kentucky'], ['LA', 'Louisiana'], ['ME', 'Maine'],
  ['MD', 'Maryland'], ['MA', 'Massachusetts'], ['MI', 'Michigan'], ['MN', 'Minnesota'],
  ['MS', 'Mississippi'], ['MO', 'Missouri'], ['MT', 'Montana'], ['NE', 'Nebraska'],
  ['NV', 'Nevada'], ['NH', 'New Hampshire'], ['NJ', 'New Jersey'], ['NM', 'New Mexico'],
  ['NY', 'New York'], ['NC', 'North Carolina'], ['ND', 'North Dakota'], ['OH', 'Ohio'],
  ['OK', 'Oklahoma'], ['OR', 'Oregon'], ['PA', 'Pennsylvania'], ['RI', 'Rhode Island'],
  ['SC', 'South Carolina'], ['SD', 'South Dakota'], ['TN', 'Tennessee'], ['TX', 'Texas'],
  ['UT', 'Utah'], ['VT', 'Vermont'], ['VA', 'Virginia'], ['WA', 'Washington'],
  ['WV', 'West Virginia'], ['WI', 'Wisconsin'], ['WY', 'Wyoming'],
];

const REPORT_REASONS = [
  { key: 'identity', label: 'Suspected fake identity or documents' },
  { key: 'duplicate', label: 'Duplicate or already-paid debt' },
  { key: 'pressure', label: 'Coercion, pressure, or a third party is benefiting' },
  { key: 'pii', label: 'Identifying information is visible' },
  { key: 'other', label: 'Something else' },
];

const CASE_STATUS = {
  draft: 'Draft',
  submitted: 'In review',
  under_review: 'In review',
  verified: 'Verified & live',
  funded: 'Fully pledged',
  paid: 'Paid to creditor',
  rejected: 'Changes requested',
  closed: 'Closed',
};

const IDENTITY_STATUS = {
  unstarted: 'Not started',
  pending: 'In review',
  verified: 'Verified',
  rejected: 'Changes requested',
};

const PAYMENT_STATUS = {
  held: 'Held in escrow',
  released: 'Released to creditor',
  refunded: 'Refunded',
  failed: 'Failed',
};

const ROLE_LABELS = {
  recipient: 'Recipient',
  donor: 'Supporter',
  reviewer: 'Reviewer',
  admin: 'Administrator',
};

const PAYOUT_METHODS = [
  { key: 'qcard', label: 'Q Card' },
  { key: 'fib', label: 'First Iraqi Bank' },
  { key: 'bank', label: 'Any Iraqi bank' },
];

const PAYOUT_ROUTES = [
  { key: 'creditor', label: 'Pay my creditor directly' },
  { key: 'recipient', label: 'Cash out to me (Q Card, FIB, or Iraqi bank)' },
];

const CASHOUT_STATUS = {
  requested: 'Requested',
  approved: 'Approved',
  rejected: 'Rejected',
  paid: 'Paid',
  cancelled: 'Cancelled',
};

const PAYOUT_ACCOUNT_STATUS = {
  pending: 'Pending review',
  verified: 'Verified',
  rejected: 'Rejected',
};

const CATEGORY_MAP = Object.fromEntries(CATEGORIES.map((item) => [item.key, item]));
const CREDITOR_MAP = Object.fromEntries(CREDITOR_TYPES.map((item) => [item.key, item]));
const STATE_MAP = Object.fromEntries(STATES);
const REPORT_MAP = Object.fromEntries(REPORT_REASONS.map((item) => [item.key, item]));
const PAYOUT_METHOD_MAP = Object.fromEntries(PAYOUT_METHODS.map((item) => [item.key, item]));

module.exports = {
  CATEGORIES,
  CATEGORY_MAP,
  CREDITOR_TYPES,
  CREDITOR_MAP,
  STATES,
  STATE_MAP,
  REPORT_REASONS,
  REPORT_MAP,
  CASE_STATUS,
  IDENTITY_STATUS,
  PAYMENT_STATUS,
  ROLE_LABELS,
  PAYOUT_METHODS,
  PAYOUT_METHOD_MAP,
  PAYOUT_ROUTES,
  CASHOUT_STATUS,
  PAYOUT_ACCOUNT_STATUS,
};
