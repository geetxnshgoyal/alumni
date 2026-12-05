const { api, setupDb, resetDb, closeDb, createDepartment, createUser, auth, pool } = require('./helpers');

beforeAll(setupDb);
beforeEach(resetDb);
afterAll(closeDb);

let admin, alumni, student;
beforeEach(async () => {
  const deptId = await createDepartment();
  admin = await createUser({ role: 'ADMIN' });
  alumni = await createUser({ role: 'ALUMNI', deptId });
  student = await createUser({ role: 'STUDENT', deptId });
});

const eventBody = {
  title: 'Meet', description: 'Annual meet', eventType: 'REUNION', mode: 'OFFLINE', venueOrLink: 'Hall',
  startAt: '2099-01-01T10:00:00Z', endAt: '2099-01-01T12:00:00Z', capacity: 5,
};
const newSurvey = (status) =>
  api().post('/api/surveys').set(auth(admin.token)).send({
    title: 'Survey title', status,
    questions: [{ questionText: 'Pick one', questionType: 'SINGLE_CHOICE', options: ['A', 'B'] }],
  });

test('drafts stay hidden from non-admins, even when asked for by status', async () => {
  const survey = (await newSurvey('DRAFT')).body.data;
  await api().post('/api/events').set(auth(admin.token)).send(eventBody);

  expect((await api().get('/api/surveys?status=DRAFT')).body.data).toHaveLength(0);
  expect((await api().get(`/api/surveys/${survey.surveyId}`)).status).toBe(404);
  expect((await api().get('/api/events?status=DRAFT')).body.data).toHaveLength(0);
  expect((await api().get('/api/events?status=DRAFT').set(auth(admin.token))).body.data).toHaveLength(1);
});

test('a single-choice answer must be one option of that question', async () => {
  const survey = (await newSurvey('ACTIVE')).body.data;
  const q = (await api().get(`/api/surveys/${survey.surveyId}`)).body.data.questions[0];
  const send = (optionIds) =>
    api().post(`/api/surveys/${survey.surveyId}/responses`).set(auth(alumni.token))
      .send({ answers: [{ questionId: q.questionId, optionIds }] });

  expect((await send([999999])).status).toBe(400);
  expect((await send(q.options.map((o) => o.optionId))).status).toBe(400);
  expect((await send([q.options[0].optionId])).status).toBe(201);
});

test('an answered connection request cannot be answered again', async () => {
  const created = await api().post('/api/connections').set(auth(alumni.token)).send({ receiverId: student.id });
  const url = `/api/connections/${created.body.data.connectionId}`;
  expect((await api().patch(`${url}/reject`).set(auth(student.token))).status).toBe(200);
  expect((await api().patch(`${url}/accept`).set(auth(student.token))).status).toBe(409);
});

test('no applications after the deadline', async () => {
  const job = await api().post('/api/jobs').set(auth(alumni.token))
    .send({ title: 'Dev', companyName: 'Acme', location: 'Pune', jobType: 'FULL_TIME', description: 'Code', applyBy: '2020-01-01' });
  const res = await api().post(`/api/jobs/${job.body.data.jobId}/apply`).set(auth(student.token)).send({});
  expect(res.status).toBe(400);
});

test('no donations after a campaign has ended', async () => {
  const campaign = await api().post('/api/campaigns').set(auth(admin.token))
    .send({ title: 'Old campaign', description: 'This campaign is over', goalAmount: 1000, startDate: '2020-01-01', endDate: '2020-02-01' });
  expect(campaign.status).toBe(201);
  const res = await api().post('/api/donations').set(auth(alumni.token))
    .send({ campaignId: campaign.body.data.campaignId, amount: 100 });
  expect(res.status).toBe(400);
});

test('cancelling an event notifies its attendees', async () => {
  const event = await api().post('/api/events').set(auth(admin.token)).send({ ...eventBody, status: 'OPEN' });
  const id = event.body.data.eventId;
  await api().post(`/api/events/${id}/register`).set(auth(student.token));
  expect((await api().patch(`/api/events/${id}/cancel`).set(auth(admin.token))).status).toBe(200);
  const { rows } = await pool.query("SELECT user_id FROM notification WHERE notif_type = 'EVENT_CANCELLED'");
  expect(rows).toEqual([{ user_id: student.id }]);
});
