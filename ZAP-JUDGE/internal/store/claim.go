package store

import (
	"context"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo/options"
)

// Who may judge a submission, and when. These are the rules of the first executor, all in
// this file so that they can be replaced: a submission is free when it is QUEUED, or
// RUNNING for longer than the lease. startedAt names the holder: a machine that lost its
// submission to another one, or to the cancel button, can no longer change it.

type State string

const (
	Ours     State = "ours"
	Missing  State = "missing"
	Finished State = "finished" // or cancelled
	Busy     State = "busy"     // another machine has it, or it waits for the next try
)

// Claim takes a submission. The submission is nil unless the state is Ours. Costs one
// operation, or two if it was not free.
func (s *Store) Claim(ctx context.Context, environment, id string) (*Submission, State, error) {
	now := time.Now()
	filter := bson.D{{Key: "_id", Value: id}, {Key: "$or", Value: bson.A{
		bson.D{{Key: "status", Value: Queued}},
		bson.D{{Key: "status", Value: Running}, {Key: "startedAt", Value: bson.D{{Key: "$lte", Value: timestamp(now.Add(-s.config.Lease))}}}},
	}}}
	update := bson.D{set(bson.D{{Key: "status", Value: Running}, {Key: "startedAt", Value: timestamp(now)}})}
	sub := &Submission{}
	err := s.submissions(environment).FindOneAndUpdate(ctx, filter, update,
		options.FindOneAndUpdate().SetReturnDocument(options.After).SetProjection(submissionFields)).Decode(sub)
	if isMissing(err) {
		state, err := s.Check(ctx, &Submission{ID: id, Environment: environment})
		return nil, state, err
	}
	if err != nil {
		return nil, "", err
	}
	sub.Environment = environment
	if sub.Mode == "" {
		sub.Mode = "SUBMIT"
	}
	return sub, Ours, nil
}

// Check tells whether the submission is still Ours. Costs one operation.
func (s *Store) Check(ctx context.Context, sub *Submission) (State, error) {
	var now struct {
		Status    string `bson:"status"`
		StartedAt string `bson:"startedAt"`
	}
	err := s.submissions(sub.Environment).FindOne(ctx, bson.D{{Key: "_id", Value: sub.ID}}, options.FindOne().
		SetProjection(bson.D{{Key: "_id", Value: 0}, {Key: "status", Value: 1}, {Key: "startedAt", Value: 1}})).Decode(&now)
	switch {
	case isMissing(err):
		return Missing, nil
	case err != nil:
		return "", err
	case now.Status == Completed || now.Status == Failed:
		return Finished, nil
	case now.Status == Running && now.StartedAt == sub.StartedAt:
		return Ours, nil
	}
	return Busy, nil
}

// Release gives the submission back after an internal error, so that the next try can
// take it at once. The message is what the student sees until then.
func (s *Store) Release(ctx context.Context, sub *Submission, message string) (State, error) {
	return s.change(ctx, sub, bson.D{
		set(bson.D{{Key: "status", Value: Queued}, {Key: "errorMessage", Value: message}}),
		{Key: "$unset", Value: bson.D{{Key: "startedAt", Value: ""}}},
	})
}

// change updates the submission only if it is still Ours.
func (s *Store) change(ctx context.Context, sub *Submission, update bson.D) (State, error) {
	done, err := s.submissions(sub.Environment).UpdateOne(ctx, bson.D{
		{Key: "_id", Value: sub.ID}, {Key: "status", Value: Running}, {Key: "startedAt", Value: sub.StartedAt},
	}, update)
	if err != nil {
		return "", err
	}
	if done.MatchedCount == 1 {
		return Ours, nil
	}
	return s.Check(ctx, sub)
}
