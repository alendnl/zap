package store

import (
	"context"
	"time"
	"uuid"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo/options"
)

// Who may judge a submission, and when. All the rules are in this file.
//
// A submission is free when it is QUEUED, or RUNNING and startedAt is older than the lease.
// Claim takes it, and Renew moves startedAt forward while the judge works. So startedAt is
// the last sign of life, which is also how the first executor reads it.
//
// The field "judge" is new. The first executor neither reads nor changes it:
//
//	judge: {by: <id of one claim>, at: <copy of startedAt>, tries: <claims that count>}
//
// A claim holds the submission while it is RUNNING, "by" is its id and "at" equals
// startedAt. If the first executor takes the submission, it changes only startedAt, so the
// two differ. Every change checks this in the same operation, so a machine that lost its
// submission cannot change it any more.
//
// All times come from the clock of the database ($$NOW), so the clocks of the machines do
// not matter.

type State string

const (
	Ours     State = "ours"
	Missing  State = "missing"
	Finished State = "finished" // or cancelled
	Busy     State = "busy"     // another machine has it, or it waits for the next try
)

// firstExecutorLease is the lease of ZAP-BE, which does not renew it.
const firstExecutorLease = 120 * time.Second

// Holder is the field "judge".
type Holder struct {
	By    string `bson:"by"`
	At    string `bson:"at"`
	Tries int    `bson:"tries"`
}

// ago is a time before now on the clock of the database, as the same text as timestamp.
func ago(d time.Duration) bson.D {
	return bson.D{{Key: "$dateToString", Value: bson.D{
		{Key: "date", Value: bson.D{{Key: "$subtract", Value: bson.A{"$$NOW", d.Milliseconds()}}}},
		{Key: "format", Value: "%Y-%m-%dT%H:%M:%S.%L000+00:00"},
	}}}
}

var heldByJudge = bson.D{{Key: "$eq", Value: bson.A{"$startedAt", "$judge.at"}}}

// Claim takes a submission and counts a try. It returns the submission if the state is
// Ours, and also without its source code if it is Finished. After an error, the submission
// may have been taken without an answer: then Release with the submission returned gives it
// back. After ErrUnreadable it was taken for certain, and Save can end it. Costs one operation, or two if it was not free.
func (s *Store) Claim(ctx context.Context, environment, id string) (*Submission, State, error) {
	mine := &Submission{ID: id, Environment: environment, Judge: Holder{By: uuid.NewV4().String()}}
	lease := bson.D{{Key: "$cond", Value: bson.A{heldByJudge, ago(s.config.Lease), ago(firstExecutorLease)}}}
	filter := bson.D{{Key: "_id", Value: id}, {Key: "$or", Value: bson.A{
		bson.D{{Key: "status", Value: Queued}},
		// Without startedAt it is free too, because null comes before every text.
		bson.D{{Key: "status", Value: Running}, {Key: "$expr", Value: bson.D{{Key: "$lte", Value: bson.A{"$startedAt", lease}}}}},
	}}}
	tries := bson.D{{Key: "$add", Value: bson.A{bson.D{{Key: "$ifNull", Value: bson.A{"$judge.tries", 0}}}, 1}}}
	update := bson.A{bson.D{set(bson.D{
		{Key: "status", Value: Running}, {Key: "startedAt", Value: ago(0)},
		{Key: "judge", Value: bson.D{{Key: "by", Value: mine.Judge.By}, {Key: "at", Value: ago(0)}, {Key: "tries", Value: tries}}},
	})}}
	sub := &Submission{}
	err := decode(s.submissions(environment).FindOneAndUpdate(ctx, filter, update,
		options.FindOneAndUpdate().SetReturnDocument(options.After).SetProjection(submissionFields)), sub)
	if isMissing(err) {
		return s.look(ctx, mine)
	}
	if err != nil {
		return mine, "", err
	}
	sub.complete(environment)
	return sub, Ours, nil
}

// look finds out why an operation did not match. Costs one operation.
func (s *Store) look(ctx context.Context, sub *Submission) (*Submission, State, error) {
	now := &Submission{}
	err := decode(s.submissions(sub.Environment).FindOne(ctx, bson.D{{Key: "_id", Value: sub.ID}},
		options.FindOne().SetProjection(stateFields)), now)
	switch {
	case isMissing(err):
		return nil, Missing, nil
	case err != nil:
		return sub, "", err
	case now.Status == Completed || now.Status == Failed:
		now.complete(sub.Environment)
		return now, Finished, nil
	case now.Status == Running && now.Judge.By == sub.Judge.By && now.Judge.At == now.StartedAt:
		return nil, Ours, nil
	}
	return nil, Busy, nil
}

// Renew keeps the submission for another lease, and tells whether it is still Ours. Costs
// one operation, or two if it is not.
func (s *Store) Renew(ctx context.Context, sub *Submission) (State, error) {
	return s.change(ctx, sub, bson.A{bson.D{set(bson.D{{Key: "startedAt", Value: ago(0)}, {Key: "judge.at", Value: ago(0)}})}})
}

// Release gives the submission back, so that the next call can take it at once. The try
// does not count if uncount is set. The message is what the student sees until then.
func (s *Store) Release(ctx context.Context, sub *Submission, uncount bool, message string) (State, error) {
	update := bson.D{
		set(bson.D{{Key: "status", Value: Queued}, {Key: "errorMessage", Value: message}}),
		{Key: "$unset", Value: bson.D{{Key: "startedAt", Value: ""}}},
	}
	if uncount {
		update = append(update, bson.E{Key: "$inc", Value: bson.D{{Key: "judge.tries", Value: -1}}})
	}
	return s.change(ctx, sub, update)
}

// change updates the submission only if it is still Ours.
func (s *Store) change(ctx context.Context, sub *Submission, update any) (State, error) {
	done, err := s.submissions(sub.Environment).UpdateOne(ctx, bson.D{
		{Key: "_id", Value: sub.ID}, {Key: "status", Value: Running},
		{Key: "judge.by", Value: sub.Judge.By}, {Key: "$expr", Value: heldByJudge},
	}, update)
	if err != nil {
		return "", err
	}
	if done.MatchedCount == 1 {
		return Ours, nil
	}
	now, state, err := s.look(ctx, sub)
	if state == Finished && sub.savedAt != "" && now.Judge.By == sub.Judge.By && now.CompletedAt == sub.savedAt {
		return Ours, nil // an earlier Save worked, only its answer was lost
	}
	return state, err
}
