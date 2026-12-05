import { auth, api } from '../api.js';
import { $, esc, toast, loading } from '../ui.js';

export async function renderCampaigns(container) {
  const user = auth.getUser();
  const isAuth = auth.isAuthenticated();

  container.innerHTML = `
    <!-- Page Header -->
    <div style="display: flex; justify-content: space-between; align-items: flex-end; flex-wrap: wrap; gap: 16px; margin-bottom: var(--space-6);">
      <div>
        <span class="caption" style="color: var(--secondary-coral);">Philanthropy & Endowments</span>
        <h1 class="page-title">Alumni Giving & Campaigns</h1>
        <p class="text-muted" style="max-width: 680px; margin: 0;">
          Directly fund campus innovation labs, student merit scholarships, and department infrastructure. Every contribution receives an official tax-deductible (Section 80G) receipt.
        </p>
      </div>
      ${
        auth.isAdmin()
          ? `
        <button id="create-campaign-btn" class="btn btn-primary">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          Create Campaign
        </button>
      `
          : ''
      }
    </div>

    <!-- Active Campaigns Grid Section -->
    <div id="campaigns-loading">${loading('Fetching active campaigns...')}</div>
    <div id="campaigns-wrapper" style="display: none;">
      <div id="campaigns-grid" class="grid grid-2" style="margin-bottom: var(--space-7);"></div>

      <!-- Donor History Section (For authenticated users) -->
      ${
        isAuth
          ? `
        <div class="card" style="margin-top: var(--space-6);">
          <div class="card-header">
            <div>
              <h3>My Contribution History</h3>
              <p class="small muted" style="margin: 0;">Download verified receipts for tax-exemption records.</p>
            </div>
            <span class="badge badge-neutral">Section 80G</span>
          </div>
          <div id="my-donations-list">
            <p class="muted small">Loading your donation records...</p>
          </div>
        </div>
      `
          : `
        <div class="card" style="text-align: center; padding: var(--space-6); background: var(--surface);">
          <h3 style="margin-bottom: 8px;">Want to track your donations & receipts?</h3>
          <p class="muted small" style="margin-bottom: 16px;">Sign in to access your donation ledger and download 80G tax receipts anytime.</p>
          <a href="#/auth" class="btn btn-primary btn-sm">Sign In to Your Account</a>
        </div>
      `
      }
    </div>

    <!-- Test Checkout Modal -->
    <div id="donate-modal" class="modal-backdrop" style="display: none;">
      <div class="modal-card">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; padding-bottom: 12px; border-bottom: 1px solid var(--border);">
          <h3 id="modal-campaign-title" style="margin: 0; font-size: 18px; font-weight: 700;">Support Campaign</h3>
          <button id="close-modal-btn" class="icon-btn btn-ghost" style="width: 32px; height: 32px;" aria-label="Close modal">&times;</button>
        </div>
        
        <p id="modal-campaign-desc" class="small muted" style="margin-bottom: 20px; line-height: 1.5;"></p>

        <form id="donate-form">
          <input type="hidden" id="modal-campaign-id" />

          <div class="field">
            <label class="label">Select Contribution Amount (₹)</label>
            <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 10px;">
              <button type="button" class="btn btn-secondary preset-btn" data-val="500">₹500</button>
              <button type="button" class="btn btn-secondary preset-btn" data-val="1000">₹1,000</button>
              <button type="button" class="btn btn-secondary preset-btn" data-val="2500">₹2,500</button>
              <button type="button" class="btn btn-secondary preset-btn" data-val="5000">₹5,000</button>
            </div>
            <input type="number" id="custom-amount" class="input" min="10" placeholder="Enter custom amount in ₹" required />
          </div>

          <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 20px; padding: 12px; background: var(--bg); border: 1px solid var(--border); border-radius: var(--radius-sm);">
            <input type="checkbox" id="is-anonymous" style="width: 18px; height: 18px; accent-color: var(--primary);" />
            <label for="is-anonymous" class="small" style="margin: 0; cursor: pointer; font-weight: 500;">
              Donate anonymously (hides your name on the public supporters list)
            </label>
          </div>

          <div style="background: var(--info-bg); border: 1px solid var(--info-border); border-radius: var(--radius-sm); padding: 12px; margin-bottom: 24px; font-size: 13px; color: var(--info);">
            <strong>Test-Mode Gateway Simulation:</strong> No live card charge will occur. The payment order and cryptographic HMAC signature will be validated in test mode.
          </div>

          <div style="display: flex; gap: 12px;">
            <button type="button" id="cancel-modal-btn" class="btn btn-secondary" style="flex: 1;">Cancel</button>
            <button type="submit" id="submit-donation-btn" class="btn btn-primary" style="flex: 2;">
              Proceed to Test Payment
            </button>
          </div>
        </form>
      </div>
    </div>
  `;

  async function loadData() {
    try {
      const campaigns = await api.get('/campaigns');
      renderCampaignCards(campaigns?.items || campaigns || []);

      if (isAuth) {
        loadMyDonations();
      }

      $('#campaigns-loading').style.display = 'none';
      $('#campaigns-wrapper').style.display = 'block';
    } catch (err) {
      $('#campaigns-loading').innerHTML = `
        <div class="card" style="text-align: center; color: var(--danger); padding: var(--space-6);">
          Failed to load campaigns: ${esc(err.message)}
        </div>
      `;
    }
  }

  function renderCampaignCards(list) {
    const grid = $('#campaigns-grid');
    if (!list || list.length === 0) {
      grid.innerHTML = '<div class="card" style="grid-column: 1 / -1;"><p class="muted">No active fundraising campaigns at the moment.</p></div>';
      return;
    }

    grid.innerHTML = list
      .map((c) => {
        const goal = Number(c.goalAmount) || 1;
        const raised = Number(c.amountRaised) || 0;
        const pct = Math.min(100, Math.round((raised / goal) * 100));

        return `
        <div class="card" style="display: flex; flex-direction: column; justify-content: space-between;">
          <div>
            <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 12px; gap: 8px;">
              <h3 style="font-size: 18px; margin: 0; line-height: 1.3;">${esc(c.title)}</h3>
              <span class="badge ${c.status === 'ACTIVE' ? 'badge-success' : 'badge-neutral'}">${esc(c.status)}</span>
            </div>
            <p class="small text-muted" style="margin-bottom: 20px; line-height: 1.5;">${esc(c.description)}</p>
          </div>

          <div>
            <div style="display: flex; justify-content: space-between; font-size: 13px; font-weight: 700; margin-bottom: 8px;">
              <span style="color: var(--primary);">₹${raised.toLocaleString('en-IN')} raised</span>
              <span class="muted">Goal: ₹${goal.toLocaleString('en-IN')} (${pct}%)</span>
            </div>
            
            <div class="progress-track" style="margin-bottom: 16px;">
              <div class="progress-fill" style="width: ${pct}%;"></div>
            </div>

            <div style="display: flex; justify-content: space-between; align-items: center; pt: 12px; border-top: 1px solid var(--border-subtle);">
              <span class="small muted" style="font-weight: 500;">
                👥 ${c.donorCount || 0} ${c.donorCount === 1 ? 'supporter' : 'supporters'}
                ${c.donorCount ? `· <button type="button" class="btn-top-donors" data-id="${c.campaignId}" aria-expanded="false" style="background:none; border:0; padding:0; color:var(--primary); font:inherit; cursor:pointer;">🏆 Top donors</button>` : ''}
              </span>
              ${
                c.status === 'ACTIVE'
                  ? `<button class="btn btn-sm btn-primary btn-donate" data-id="${c.campaignId}" data-title="${esc(c.title)}" data-desc="${esc(c.description)}">Contribute Now</button>`
                  : '<span class="small muted">Campaign closed</span>'
              }
            </div>
            ${
              auth.isAdmin()
                ? `<div style="display: flex; gap: 8px; justify-content: flex-end; margin-top: 12px;">
                    <button type="button" class="btn btn-sm btn-ghost btn-edit-campaign" data-id="${c.campaignId}">Edit</button>
                    ${c.status === 'ACTIVE' ? `<button type="button" class="btn btn-sm btn-ghost btn-close-campaign" data-id="${c.campaignId}">Close</button>` : ''}
                  </div>`
                : ''
            }
            <div class="top-donors-list small" data-id="${c.campaignId}" hidden style="margin-top: 12px;"></div>
          </div>
        </div>
      `;
      })
      .join('');

    grid.querySelectorAll('.btn-top-donors').forEach((btn) => {
      btn.addEventListener('click', () =>
        toggleTopDonors(btn, grid.querySelector(`.top-donors-list[data-id="${btn.dataset.id}"]`))
      );
    });

    grid.querySelectorAll('.btn-edit-campaign').forEach((btn) => {
      btn.addEventListener('click', () => openCampaignForm(list.find((c) => c.campaignId === Number(btn.dataset.id))));
    });

    grid.querySelectorAll('.btn-close-campaign').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Close this campaign? It will stop accepting donations.')) return;
        try {
          await api.patch(`/campaigns/${btn.dataset.id}/close`, {});
          toast('Campaign closed', 'success');
          loadData();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });

    grid.querySelectorAll('.btn-donate').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!isAuth) {
          window.location.hash = '#/auth';
          return;
        }
        openDonationModal(btn.dataset.id, btn.dataset.title, btn.dataset.desc);
      });
    });
  }

  // One form for both create (no campaign) and edit (existing campaign).
  function openCampaignForm(campaign) {
    const day = (d) => (d ? String(d).slice(0, 10) : '');
    const holder = document.createElement('div');
    holder.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-card">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px;">
            <h3 style="margin: 0;">${campaign ? 'Edit Campaign' : 'Create Campaign'}</h3>
            <button type="button" class="icon-btn btn-ghost cf-close" aria-label="Close">&times;</button>
          </div>
          <form class="cf-form" style="display: flex; flex-direction: column; gap: 12px;">
            <div class="field" style="margin:0;"><label for="cf-title">Title</label>
              <input type="text" id="cf-title" required minlength="3" maxlength="200" value="${esc(campaign?.title || '')}" /></div>
            <div class="field" style="margin:0;"><label for="cf-desc">Description</label>
              <textarea id="cf-desc" required minlength="10" rows="3">${esc(campaign?.description || '')}</textarea></div>
            <div class="field" style="margin:0;"><label for="cf-goal">Goal amount (₹)</label>
              <input type="number" id="cf-goal" required min="1" step="1" value="${campaign?.goalAmount || ''}" /></div>
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
              <div class="field" style="margin:0;"><label for="cf-start">Start date</label>
                <input type="date" id="cf-start" required value="${day(campaign?.startDate)}" /></div>
              <div class="field" style="margin:0;"><label for="cf-end">End date</label>
                <input type="date" id="cf-end" required value="${day(campaign?.endDate)}" /></div>
            </div>
            <div style="display: flex; justify-content: flex-end; gap: 8px;">
              <button type="button" class="btn btn-ghost cf-close">Cancel</button>
              <button type="submit" class="btn btn-primary">${campaign ? 'Save Changes' : 'Create Campaign'}</button>
            </div>
          </form>
        </div>
      </div>`;
    container.appendChild(holder);
    const close = () => holder.remove();
    holder.querySelectorAll('.cf-close').forEach((b) => b.addEventListener('click', close));

    holder.querySelector('.cf-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = {
        title: holder.querySelector('#cf-title').value.trim(),
        description: holder.querySelector('#cf-desc').value.trim(),
        goalAmount: Number(holder.querySelector('#cf-goal').value),
        startDate: holder.querySelector('#cf-start').value,
        endDate: holder.querySelector('#cf-end').value,
      };
      if (body.endDate < body.startDate) {
        toast('End date must be on or after the start date', 'error');
        return;
      }
      try {
        if (campaign) await api.patch(`/campaigns/${campaign.campaignId}`, body);
        else await api.post('/campaigns', body);
        toast(campaign ? 'Campaign updated' : 'Campaign created', 'success');
        close();
        loadData();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }

  $('#create-campaign-btn')?.addEventListener('click', () => openCampaignForm());

  async function toggleTopDonors(btn, box) {
    const open = box.hidden;
    box.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    if (!open || box.dataset.loaded) return;

    box.innerHTML = '<span class="muted">Loading…</span>';
    try {
      const donors = await api.get(`/donations/campaign/${btn.dataset.id}/top-donors?limit=3`);
      box.innerHTML = `<ol style="margin: 0; padding-left: 18px;">${(donors || [])
        .map(
          (d) => `<li>
            <strong>#${d.rank} ${esc(d.donorName)}</strong>
            <span class="muted">· ₹${Number(d.totalAmount).toLocaleString('en-IN')} (${d.sharePercent}%)</span>
          </li>`
        )
        .join('')}</ol>`;
      box.dataset.loaded = '1';
    } catch (err) {
      box.innerHTML = `<span style="color: var(--danger);">${esc(err.message)}</span>`;
    }
  }

  async function loadMyDonations() {
    const box = $('#my-donations-list');
    if (!box) return;

    try {
      const res = await api.get('/donations/my');
      const items = res?.items || res || [];
      if (items.length === 0) {
        box.innerHTML = '<p class="muted small" style="padding: 16px 0;">You have not made any donations yet. Support a student initiative above!</p>';
        return;
      }

      box.innerHTML = `
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Campaign</th>
                <th>Amount</th>
                <th>Status</th>
                <th>Receipt</th>
              </tr>
            </thead>
            <tbody>
              ${items
                .map((d) => {
                  const isSuccess = d.donationStatus === 'SUCCESS';
                  return `
                  <tr>
                    <td>${new Date(d.createdAt).toLocaleDateString('en-IN')}</td>
                    <td><strong>${esc(d.campaignTitle || 'General Campaign')}</strong></td>
                    <td style="font-weight: 700; color: var(--text);">₹${Number(d.amount).toLocaleString('en-IN')}</td>
                    <td>
                      <span class="badge ${isSuccess ? 'badge-success' : 'badge-warning'}">
                        ${esc(d.donationStatus)}
                      </span>
                    </td>
                    <td>
                      ${
                        isSuccess
                          ? `<button type="button" class="btn btn-sm btn-secondary btn-receipt" data-id="${d.donationId}" style="font-size: 12px; gap: 4px;">
                               <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                               Receipt (80G)
                             </button>`
                          : '<span class="muted small">—</span>'
                      }
                    </td>
                  </tr>
                `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      `;
      box.querySelectorAll('.btn-receipt').forEach((btn) => btn.addEventListener('click', () => openReceipt(btn.dataset.id)));
    } catch {
      box.innerHTML = '<p class="muted small">Could not load past donations.</p>';
    }
  }

  // A plain link can't send the Bearer token, so fetch the receipt through the API client and open it.
  async function openReceipt(donationId) {
    const win = window.open('', '_blank'); // opened before the await so popup blockers allow it
    try {
      const html = await api.get(`/donations/${donationId}/receipt`, { format: 'html' });
      win.document.write(html);
      win.document.close();
      // The page's CSP blocks the receipt's inline onclick, so wire the Print button from here.
      win.document.querySelector('button')?.addEventListener('click', () => win.print());
    } catch (err) {
      win?.close();
      toast(err.message || 'Could not open receipt', 'error');
    }
  }

  function openDonationModal(id, title, desc) {
    $('#modal-campaign-id').value = id;
    $('#modal-campaign-title').textContent = title;
    $('#modal-campaign-desc').textContent = desc;
    $('#custom-amount').value = '1000';
    $('#donate-modal').style.display = 'flex';
  }

  function closeModal() {
    $('#donate-modal').style.display = 'none';
  }

  $('#close-modal-btn')?.addEventListener('click', closeModal);
  $('#cancel-modal-btn')?.addEventListener('click', closeModal);

  container.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('#custom-amount').value = btn.dataset.val;
    });
  });

  async function payWithRazorpay(donation, order) {
    if (!window.Razorpay) {
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://checkout.razorpay.com/v1/checkout.js';
        script.onload = resolve;
        script.onerror = () => reject(new Error('Could not load the payment window. Check your connection.'));
        document.head.appendChild(script);
      });
    }
    closeModal(); // so our dialog doesn't sit on top of Razorpay's
    return new Promise((resolve, reject) => {
      new window.Razorpay({
        key: order.keyId,
        order_id: order.orderId,
        amount: Math.round(order.amount * 100),
        currency: order.currency,
        name: 'GradLink',
        description: 'Alumni campaign donation (test mode)',
        handler: (r) => resolve({ gatewayPaymentId: r.razorpay_payment_id, signature: r.razorpay_signature }),
        modal: {
          ondismiss: async () => {
            await api
              .post('/donations/fail', { donationId: donation.donationId, gatewayOrderId: order.orderId, reason: 'Checkout closed' })
              .catch(() => {});
            reject(new Error('Payment cancelled'));
          },
        },
      }).open();
    });
  }

  $('#donate-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#submit-donation-btn');
    btn.disabled = true;
    btn.textContent = 'Verifying in Test Mode...';

    const campaignId = Number($('#modal-campaign-id').value);
    const amount = Number($('#custom-amount').value);
    const isAnonymous = $('#is-anonymous').checked;

    try {
      // 1. Create Order
      const res = await api.post('/donations', { campaignId, amount, isAnonymous });
      const { donation, gatewayOrder } = res;

      // 2. The checkout returns a signed payment: Razorpay's popup when configured, else the built-in simulator
      const payment =
        gatewayOrder.mode === 'razorpay'
          ? await payWithRazorpay(donation, gatewayOrder)
          : await api.post(`/donations/${donation.donationId}/test-checkout`, {});

      // 3. Server verifies the HMAC signature and settles the donation; api.post throws on failure
      await api.post('/donations/verify', {
        donationId: donation.donationId,
        gatewayOrderId: gatewayOrder.orderId,
        gatewayPaymentId: payment.gatewayPaymentId,
        signature: payment.signature,
      });

      closeModal();
      toast('Thank you for your generous contribution! 80G Receipt generated.', 'success');
      loadData();
    } catch (err) {
      toast(err.message || 'Payment initiation failed', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Proceed to Test Payment';
    }
  });

  loadData();
}
