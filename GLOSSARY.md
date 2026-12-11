# Cadence

A course platform where learners buy courses, watch lessons, and can ask for their money back.

## Language

### Purchases

**Purchase**:
One payment by a learner for one course, recording the amount actually paid.
_Avoid_: order, transaction

### Refunds

**Refund**:
A learner's request to have one Purchase undone, which staff approve or decline by hand. An approved Refund returns the Refundable Amount and ends the learner's access to the course at once; there are no partial Refunds.
_Avoid_: Chargeback, Reversal, Cancellation, cancel my purchase

**Requested**:
The state of a Refund that staff have not yet approved or declined.
_Avoid_: Pending, Open, Raised

**Approved**:
The state of a Refund that staff have accepted.

**Declined**:
The state of a Refund that staff have turned down; the Purchase and the learner's access are unchanged.
_Avoid_: Rejected, Denied

**Resolved**:
Either Approved or Declined.

**Refundable Amount**:
What a learner gets back if a Refund is approved: always the amount actually paid for that Purchase.
_Avoid_: list price, refund price

**Refund Eligibility**:
Whether a learner may request a Refund on a Purchase: the Purchase is inside the Refund Window, under the Watch Limit and the Completion Limit, is not a claimed Team Seat, and has no Refund already Requested.

**Refund Window**:
The period, counted in whole calendar days and including the last day, after a Purchase during which a Refund may be requested.
_Avoid_: cancel window

**Watch Limit**:
The amount of course video watched at which a learner is no longer eligible for a Refund.

**Completion Limit**:
The share of a course's lessons completed at which a learner is no longer eligible for a Refund.

**Chargeback**:
Reserved for a cardholder's bank forcibly reclaiming a payment through a dispute. Not modelled in Cadence today; never use it for a Refund.
