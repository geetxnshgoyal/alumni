const { api, setupDb, resetDb, closeDb, createDepartment, createUser, auth } = require('./helpers');
const gateway = require('../src/modules/donations/payment-gateway.service');

beforeAll(setupDb);
beforeEach(resetDb);
afterAll(closeDb);
afterEach(() => {
  gateway.useRazorpay = false;
  jest.restoreAllMocks();
});

test('with Razorpay on: order comes from Razorpay, simulator is off, only a valid signature settles', async () => {
  const deptId = await createDepartment();
  const admin = await createUser({ role: 'ADMIN' });
  const donor = await createUser({ role: 'ALUMNI', deptId });
  const campaign = await api().post('/api/campaigns').set(auth(admin.token))
    .send({ title: 'Library fund', description: 'Books for the library', goalAmount: 1000, startDate: '2026-01-01', endDate: '2099-01-01' });

  gateway.useRazorpay = true;
  const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ id: 'order_rzp123' }) });
  const created = await api().post('/api/donations').set(auth(donor.token))
    .send({ campaignId: campaign.body.data.campaignId, amount: 150 });

  expect(created.body.data.gatewayOrder).toMatchObject({ orderId: 'order_rzp123', mode: 'razorpay' });
  expect(JSON.parse(fetchMock.mock.calls[0][1].body).amount).toBe(15000);

  const { donationId } = created.body.data.donation;
  expect((await api().post(`/api/donations/${donationId}/test-checkout`).set(auth(donor.token))).status).toBe(404);

  const verify = (signature) =>
    api().post('/api/donations/verify').set(auth(donor.token))
      .send({ donationId, gatewayOrderId: 'order_rzp123', gatewayPaymentId: 'pay_rzp123', signature });
  expect((await verify('0'.repeat(64))).status).toBe(400);
  const ok = await verify(gateway.generateSignature({ orderId: 'order_rzp123', paymentId: 'pay_rzp123' }));
  expect(ok.body.data.donationStatus).toBe('SUCCESS');
});
