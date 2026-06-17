const state = {
  data: null,
  selectedRequestId: null,
  statusFilter: "all",
  selectedTemplateId: null
};

const els = {
  stats: document.querySelector("#stats"),
  statusFilter: document.querySelector("#statusFilter"),
  requestList: document.querySelector("#requestList"),
  requestDetail: document.querySelector("#requestDetail"),
  selectedHint: document.querySelector("#selectedHint"),
  orderList: document.querySelector("#orderList"),
  eventList: document.querySelector("#eventList"),
  requestForm: document.querySelector("#requestForm"),
  departmentSelect: document.querySelector("#departmentSelect"),
  refreshBtn: document.querySelector("#refreshBtn"),
  toast: document.querySelector("#toast"),
  templateSelect: document.querySelector("#templateSelect"),
  templateIdInput: document.querySelector("#templateId"),
  manageTemplatesBtn: document.querySelector("#manageTemplatesBtn"),
  saveAsTemplateBtn: document.querySelector("#saveAsTemplateBtn"),
  saveTemplateModal: document.querySelector("#saveTemplateModal"),
  saveTemplateForm: document.querySelector("#saveTemplateForm"),
  templatePreview: document.querySelector("#templatePreview"),
  manageTemplatesModal: document.querySelector("#manageTemplatesModal"),
  templateManagerList: document.querySelector("#templateManagerList"),
  templateRequesterInput: document.querySelector("#templateRequester")
};

const statusClass = {
  quote_pending: "warning",
  pending_approval: "warning",
  approved: "blue",
  ordered: "blue",
  partially_received: "warning",
  received: "",
  exception: "danger",
  rejected: "danger"
};

function money(value) {
  return new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency: "CNY",
    maximumFractionDigits: 0
  }).format(Number(value || 0));
}

function dateText(value) {
  if (!value) return "-";
  return new Date(value).toLocaleString("zh-CN", { hour12: false });
}

function toast(message) {
  els.toast.textContent = message;
  els.toast.classList.add("show");
  window.clearTimeout(toast.timer);
  toast.timer = window.setTimeout(() => els.toast.classList.remove("show"), 2200);
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options
  });
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.error || "请求失败");
  }
  return payload;
}

async function load() {
  state.data = await api("/api/bootstrap");
  if (!state.selectedRequestId && state.data.requests.length) {
    state.selectedRequestId = state.data.requests[0].id;
  }
  if (!state.data.requests.some((item) => item.id === state.selectedRequestId)) {
    state.selectedRequestId = state.data.requests[0]?.id || null;
  }
  render();
}

function replaceData(payload) {
  state.data = payload;
  if (!state.data.requests.some((item) => item.id === state.selectedRequestId)) {
    state.selectedRequestId = state.data.requests[0]?.id || null;
  }
  render();
}

function render() {
  renderStatusFilter();
  renderDepartments();
  renderStats();
  renderTemplateSelect();
  renderRequests();
  renderDetail();
  renderOrders();
  renderEvents();
}

function renderStatusFilter() {
  const current = els.statusFilter.value || state.statusFilter;
  const entries = Object.entries(state.data.statusLabels);
  els.statusFilter.innerHTML = `<option value="all">全部状态</option>${entries
    .map(([value, label]) => `<option value="${value}">${label}</option>`)
    .join("")}`;
  els.statusFilter.value = current;
}

function renderDepartments() {
  els.departmentSelect.innerHTML = state.data.departments.map((item) => `<option value="${item}">${item}</option>`).join("");
}

function currentRequester() {
  const requesterInput = els.requestForm.querySelector('input[name="requester"]');
  return requesterInput ? requesterInput.value.trim() : "";
}

function sortedTemplatesForUser(requester) {
  if (!requester) return [];
  return state.data.templates
    .filter((t) => t.creator === requester)
    .sort((a, b) => new Date(b.lastUsedAt) - new Date(a.lastUsedAt));
}

function renderTemplateSelect() {
  const requester = currentRequester();
  const templates = sortedTemplatesForUser(requester);
  const currentValue = state.selectedTemplateId || "";
  if (!templates.length) {
    els.templateSelect.innerHTML = `<option value="">-- 无可用模板，请先输入申请人 --</option>`;
    els.templateSelect.disabled = true;
    return;
  }
  els.templateSelect.disabled = false;
  els.templateSelect.innerHTML = `<option value="">-- 不使用模板 --</option>${templates
    .map((t) => `<option value="${t.id}">${t.name}（${t.itemName}）</option>`)
    .join("")}`;
  els.templateSelect.value = currentValue;
}

function renderStats() {
  const stats = state.data.stats;
  els.stats.innerHTML = [
    ["申请总数", stats.totalRequests],
    ["待审批", stats.pendingApproval],
    ["待收货采购单", stats.pendingReceive],
    ["未关闭异常", stats.exceptionCount],
    ["已下单金额", money(stats.orderedAmount)]
  ]
    .map(([label, value]) => `<div class="stat"><span>${label}</span><strong>${value}</strong></div>`)
    .join("");
}

function filteredRequests() {
  if (state.statusFilter === "all") return state.data.requests;
  return state.data.requests.filter((request) => request.status === state.statusFilter);
}

function renderRequests() {
  const requests = filteredRequests();
  if (!requests.length) {
    els.requestList.innerHTML = `<div class="empty">没有符合条件的采购申请</div>`;
    return;
  }
  els.requestList.innerHTML = requests
    .map((request) => {
      const selected = request.id === state.selectedRequestId ? " active" : "";
      const templateBadge = request.templateName
        ? `<span class="template-tag" title="来源模板">模板：${request.templateName}</span>`
        : "";
      return `
        <article class="request-card${selected}" data-request-id="${request.id}">
          <h3>${request.itemName}</h3>
          <div class="request-meta">
            <span class="badge ${statusClass[request.status] || ""}">${request.statusLabel}</span>
            <span>${request.requestNo}</span>
            <span>${request.department}</span>
            <span>预算 ${money(request.budget)}</span>
            <span>需用 ${request.neededDate}</span>
            ${templateBadge}
          </div>
        </article>
      `;
    })
    .join("");
}

function selectedRequest() {
  return state.data.requests.find((request) => request.id === state.selectedRequestId);
}

function renderDetail() {
  const request = selectedRequest();
  if (!request) {
    els.selectedHint.textContent = "";
    els.saveAsTemplateBtn.style.display = "none";
    els.requestDetail.className = "detail-empty";
    els.requestDetail.textContent = "请选择一条采购申请";
    return;
  }
  els.selectedHint.textContent = request.requestNo;
  els.saveAsTemplateBtn.style.display = "";
  els.requestDetail.className = "detail-body";
  const templateTag = request.templateName
    ? `<span class="template-tag" title="来源模板">来自模板：${request.templateName}</span>`
    : "";
  els.requestDetail.innerHTML = `
    <div class="summary-grid">
      <div class="summary-item"><span>申请人</span><strong>${request.requester}</strong></div>
      <div class="summary-item"><span>数量</span><strong>${request.quantity}</strong></div>
      <div class="summary-item"><span>预算</span><strong>${money(request.budget)}</strong></div>
      <div class="summary-item"><span>品类</span><strong>${request.category}</strong></div>
      <div class="summary-item"><span>需用日期</span><strong>${request.neededDate}</strong></div>
      <div class="summary-item"><span>状态</span><strong>${request.statusLabel}</strong></div>
    </div>
    ${templateTag ? `<div style="margin-bottom:12px;">${templateTag}</div>` : ""}
    <p>${request.reason}</p>
    ${renderQuotes(request)}
    ${renderQuoteForm(request)}
    ${renderApprovals(request)}
  `;
}

function renderQuotes(request) {
  const quoteCards = request.quotes.length
    ? request.quotes
        .map((quote) => {
          const isSelected = quote.id === request.selectedQuoteId;
          return `
            <article class="quote-card ${isSelected ? "selected" : ""}">
              <div class="quote-head">
                <div>
                  <h4>${quote.supplier?.name || "未知供应商"}</h4>
                  <div class="quote-meta">
                    <span>单价 ${money(quote.unitPrice)}</span>
                    <span>合计 ${money(quote.totalAmount)}</span>
                    <span>${quote.leadDays} 天交付</span>
                    <span>${quote.warranty}</span>
                  </div>
                </div>
                <span class="badge ${isSelected ? "" : "blue"}">${isSelected ? "已选定" : `评分 ${quote.supplier?.rating || "-"}`}</span>
              </div>
              <div class="quote-actions">
                <button class="secondary" data-action="selectQuote" data-quote-id="${quote.id}" ${request.orderId ? "disabled" : ""}>选定报价</button>
              </div>
            </article>
          `;
        })
        .join("")
    : `<div class="empty">还没有供应商报价</div>`;
  return `
    <div class="section-title"><h3>供应商报价</h3></div>
    <div class="quote-list">${quoteCards}</div>
  `;
}

function renderQuoteForm(request) {
  const canQuote = ["quote_pending", "pending_approval", "rejected"].includes(request.status);
  if (!canQuote) return "";
  return `
    <form class="inline-form" data-form="quote">
      <label>
        <span>供应商</span>
        <select name="supplierId" required>
          ${state.data.suppliers.map((supplier) => `<option value="${supplier.id}">${supplier.name}</option>`).join("")}
        </select>
      </label>
      <label>
        <span>单价</span>
        <input name="unitPrice" type="number" min="1" required />
      </label>
      <label>
        <span>交付天数</span>
        <input name="leadDays" type="number" min="1" required />
      </label>
      <label>
        <span>质保</span>
        <input name="warranty" required placeholder="如 一年质保" />
      </label>
      <label class="full">
        <span>备注</span>
        <textarea name="note" rows="2"></textarea>
      </label>
      <button class="full" type="submit">追加报价</button>
    </form>
  `;
}

function renderApprovals(request) {
  const approvals = request.approvals.length
    ? request.approvals
        .map(
          (approval) => `
          <div class="approval-card">
            <strong>${approval.role}：${approval.decision === "approved" ? "通过" : "驳回"}</strong>
            <div class="quote-meta">
              <span>${approval.approver}</span>
              <span>${dateText(approval.createdAt)}</span>
              <span>${approval.note || "无备注"}</span>
            </div>
          </div>
        `
        )
        .join("")
    : `<div class="empty">还没有审批记录</div>`;
  const canApprove = request.status === "pending_approval";
  return `
    <div class="section-title"><h3>审批记录</h3></div>
    <div class="approval-list">${approvals}</div>
    ${
      canApprove
        ? `
      <form class="inline-form" data-form="approval">
        <label>
          <span>审批角色</span>
          <select name="role">
            <option value="部门负责人">部门负责人</option>
            <option value="财务审核">财务审核</option>
          </select>
        </label>
        <label>
          <span>审批人</span>
          <input name="approver" required placeholder="姓名" />
        </label>
        <label>
          <span>意见</span>
          <select name="decision">
            <option value="approved">通过</option>
            <option value="rejected">驳回</option>
          </select>
        </label>
        <label>
          <span>备注</span>
          <input name="note" placeholder="可选" />
        </label>
        <button class="full" type="submit">提交审批</button>
      </form>
    `
        : ""
    }
  `;
}

function renderOrders() {
  if (!state.data.orders.length) {
    els.orderList.innerHTML = `<div class="empty">还没有采购单</div>`;
    return;
  }
  els.orderList.innerHTML = state.data.orders
    .map((order) => {
      const percent = Math.round((order.receivedQuantity / order.quantity) * 100);
      const canReceive = ["ordered", "partially_received"].includes(order.status);
      return `
        <article class="order-card" data-order-id="${order.id}">
          <div class="order-head">
            <div>
              <h3>${order.orderNo}</h3>
              <div class="order-meta">
                <span>${order.request?.itemName || "-"}</span>
                <span>${order.supplier?.name || "-"}</span>
                <span>${money(order.totalAmount)}</span>
              </div>
            </div>
            <span class="badge ${statusClass[order.status] || ""}">${state.data.statusLabels[order.status] || order.status}</span>
          </div>
          <div class="progress"><span style="width:${percent}%"></span></div>
          <div class="order-meta"><span>已收 ${order.receivedQuantity}/${order.quantity}</span><span>更新时间 ${dateText(order.updatedAt)}</span></div>
          ${
            canReceive
              ? `
              <form class="inline-form" data-form="receive">
                <label><span>收货数量</span><input name="quantity" type="number" min="1" max="${order.quantity - order.receivedQuantity}" required /></label>
                <label><span>验收人</span><input name="inspector" required /></label>
                <label class="full"><span>备注</span><input name="note" /></label>
                <button class="full" type="submit">登记收货</button>
              </form>
            `
              : ""
          }
          <form class="inline-form" data-form="exception">
            <label><span>异常类型</span><input name="type" required placeholder="如 少发、破损、延期" /></label>
            <label><span>负责人</span><input name="owner" required /></label>
            <label class="full"><span>异常说明</span><textarea name="description" rows="2" required></textarea></label>
            <button class="full warning" type="submit">登记异常</button>
          </form>
        </article>
      `;
    })
    .join("");
}

function renderEvents() {
  els.eventList.innerHTML = state.data.events
    .map(
      (event) => `
      <div class="event-item">
        ${event.message}
        <time>${dateText(event.createdAt)}</time>
      </div>
    `
    )
    .join("");
}

function openModal(modal) {
  modal.style.display = "flex";
}

function closeModal(modal) {
  modal.style.display = "none";
}

function fillFormFromTemplate(template) {
  const form = els.requestForm;
  form.itemName.value = template.itemName;
  form.category.value = template.category;
  form.department.value = template.department;
  form.quantity.value = template.quantity;
  form.budget.value = template.budget;
  form.reason.value = template.reason;
  els.templateIdInput.value = template.id;
  state.selectedTemplateId = template.id;
}

function clearTemplateSelection() {
  els.templateIdInput.value = "";
  state.selectedTemplateId = null;
}

function openSaveTemplateModal() {
  const request = selectedRequest();
  if (!request) {
    toast("请先选择一条采购申请");
    return;
  }
  els.templatePreview.innerHTML = `
    <h4>将保存以下字段</h4>
    <div class="preview-grid">
      <div><span>物品</span><strong>${request.itemName}</strong></div>
      <div><span>品类</span><strong>${request.category}</strong></div>
      <div><span>部门</span><strong>${request.department}</strong></div>
      <div><span>申请人</span><strong>${request.requester}</strong></div>
      <div><span>数量</span><strong>${request.quantity}</strong></div>
      <div><span>预算</span><strong>${money(request.budget)}</strong></div>
      <div class="preview-full"><span>采购原因</span><strong>${request.reason}</strong></div>
    </div>
  `;
  els.saveTemplateForm.reset();
  openModal(els.saveTemplateModal);
}

async function handleSaveTemplate(event) {
  event.preventDefault();
  const request = selectedRequest();
  if (!request) {
    toast("请先选择采购申请");
    return;
  }
  const payload = formPayload(event.currentTarget);
  try {
    await api("/api/templates", {
      method: "POST",
      body: JSON.stringify({
        ...payload,
        itemName: request.itemName,
        category: request.category,
        department: request.department,
        requester: request.requester,
        quantity: request.quantity,
        budget: request.budget,
        reason: request.reason
      })
    });
    closeModal(els.saveTemplateModal);
    const data = await api("/api/bootstrap");
    replaceData(data);
    toast(`模板「${payload.name}」已保存`);
  } catch (error) {
    toast(error.message);
  }
}

function renderTemplateManagerList() {
  const requester = currentRequester();
  const templates = sortedTemplatesForUser(requester);
  if (!requester) {
    els.templateManagerList.innerHTML = `<div class="template-empty">请先在左侧「申请人」字段中输入姓名以查看模板</div>`;
    return;
  }
  if (!templates.length) {
    els.templateManagerList.innerHTML = `<div class="template-empty">您暂无模板，可从申请详情中保存为模板</div>`;
    return;
  }
  els.templateManagerList.innerHTML = templates
    .map((template) => `
      <div class="template-item" data-template-id="${template.id}">
        <div class="template-item-head">
          <h4>${template.name}</h4>
          <div class="template-item-actions">
            <button type="button" class="secondary small" data-action="useTemplate" data-template-id="${template.id}">使用</button>
            <button type="button" class="danger small" data-action="deleteTemplate" data-template-id="${template.id}">删除</button>
          </div>
        </div>
        <div class="template-item-meta">
          <span>${template.itemName}</span>
          <span>${template.category}</span>
          <span>${template.department}</span>
          <span>数量 ${template.quantity}</span>
          <span>预算 ${money(template.budget)}</span>
          <span>最近使用 ${dateText(template.lastUsedAt)}</span>
        </div>
      </div>
    `)
    .join("");
}

function openManageTemplatesModal() {
  const requester = currentRequester();
  if (!requester) {
    toast("请先输入申请人姓名");
    return;
  }
  els.templateRequesterInput.value = requester;
  els.templateRequesterInput.readOnly = true;
  renderTemplateManagerList();
  openModal(els.manageTemplatesModal);
}

async function handleUseTemplate(templateId) {
  const requester = currentRequester();
  const template = state.data.templates.find((t) => t.id === templateId && t.creator === requester);
  if (!template) {
    toast("模板不存在或不属于当前申请人");
    return;
  }
  try {
    await api(`/api/templates/${templateId}/use`, {
      method: "POST",
      body: JSON.stringify({ requester })
    });
    const data = await api("/api/bootstrap");
    replaceData(data);
  } catch (error) {
    toast(error.message);
    return;
  }
  const fresh = state.data.templates.find((t) => t.id === templateId);
  if (fresh) {
    fillFormFromTemplate(fresh);
  }
  closeModal(els.manageTemplatesModal);
  toast(`已填充模板「${template.name}」，可继续修改后提交`);
}

async function handleDeleteTemplate(templateId) {
  if (!confirm("确定删除该模板吗？")) return;
  const requester = currentRequester();
  try {
    await api(`/api/templates/${templateId}`, {
      method: "DELETE",
      body: JSON.stringify({ requester })
    });
    const data = await api("/api/bootstrap");
    replaceData(data);
    renderTemplateManagerList();
    renderTemplateSelect();
    toast("模板已删除");
  } catch (error) {
    toast(error.message);
  }
}

function formPayload(form) {
  const formData = new FormData(form);
  return Object.fromEntries(formData.entries());
}

els.requestList.addEventListener("click", (event) => {
  const card = event.target.closest("[data-request-id]");
  if (!card) return;
  state.selectedRequestId = card.dataset.requestId;
  render();
});

els.statusFilter.addEventListener("change", (event) => {
  state.statusFilter = event.target.value;
  renderRequests();
});

els.refreshBtn.addEventListener("click", async () => {
  await load();
  toast("数据已刷新");
});

els.requestForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    const payload = formPayload(form);
    const data = await api("/api/requests", { method: "POST", body: JSON.stringify(payload) });
    form.reset();
    clearTemplateSelection();
    replaceData(data);
    toast("采购申请已提交");
  } catch (error) {
    toast(error.message);
  }
});

els.requestDetail.addEventListener("click", async (event) => {
  const selectButton = event.target.closest("[data-action='selectQuote']");
  if (!selectButton) return;
  const request = selectedRequest();
  try {
    const data = await api(`/api/requests/${request.id}/select-quote`, {
      method: "POST",
      body: JSON.stringify({ quoteId: selectButton.dataset.quoteId })
    });
    replaceData(data);
    toast("已选定报价");
  } catch (error) {
    toast(error.message);
  }
});

els.requestDetail.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  const request = selectedRequest();
  try {
    const payload = formPayload(form);
    const endpoint =
      form.dataset.form === "quote" ? `/api/requests/${request.id}/quotes` : `/api/requests/${request.id}/approve`;
    const data = await api(endpoint, { method: "POST", body: JSON.stringify(payload) });
    replaceData(data);
    toast(form.dataset.form === "quote" ? "报价已保存" : "审批已提交");
  } catch (error) {
    toast(error.message);
  }
});

els.orderList.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  const card = form.closest("[data-order-id]");
  const orderId = card.dataset.orderId;
  const endpoint = form.dataset.form === "receive" ? `/api/orders/${orderId}/receive` : `/api/orders/${orderId}/exception`;
  try {
    const data = await api(endpoint, { method: "POST", body: JSON.stringify(formPayload(form)) });
    replaceData(data);
    toast(form.dataset.form === "receive" ? "收货已登记" : "异常已登记");
  } catch (error) {
    toast(error.message);
  }
});

els.templateSelect.addEventListener("change", async (event) => {
  const templateId = event.target.value;
  if (!templateId) {
    clearTemplateSelection();
    return;
  }
  const requester = currentRequester();
  const template = state.data.templates.find((t) => t.id === templateId && t.creator === requester);
  if (!template) {
    toast("模板不存在或不属于当前申请人");
    els.templateSelect.value = "";
    clearTemplateSelection();
    return;
  }
  try {
    await api(`/api/templates/${templateId}/use`, {
      method: "POST",
      body: JSON.stringify({ requester })
    });
    const data = await api("/api/bootstrap");
    replaceData(data);
  } catch (error) {
    toast(error.message);
    return;
  }
  const fresh = state.data.templates.find((t) => t.id === templateId);
  if (fresh) {
    fillFormFromTemplate(fresh);
  }
  toast(`已填充模板「${template.name}」，可继续修改后提交`);
});

els.manageTemplatesBtn.addEventListener("click", openManageTemplatesModal);
els.saveAsTemplateBtn.addEventListener("click", openSaveTemplateModal);
els.saveTemplateForm.addEventListener("submit", handleSaveTemplate);

document.querySelectorAll("[data-close-modal]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const modal = document.getElementById(btn.dataset.closeModal);
    if (modal) closeModal(modal);
  });
});

document.querySelectorAll(".modal").forEach((modal) => {
  modal.addEventListener("click", (event) => {
    if (event.target === modal) closeModal(modal);
  });
});

const requesterInput = els.requestForm.querySelector('input[name="requester"]');
if (requesterInput) {
  requesterInput.addEventListener("input", () => {
    state.selectedTemplateId = null;
    renderTemplateSelect();
  });
}

els.templateManagerList.addEventListener("click", async (event) => {
  const useBtn = event.target.closest("[data-action='useTemplate']");
  if (useBtn) {
    event.stopPropagation();
    await handleUseTemplate(useBtn.dataset.templateId);
    return;
  }
  const deleteBtn = event.target.closest("[data-action='deleteTemplate']");
  if (deleteBtn) {
    event.stopPropagation();
    await handleDeleteTemplate(deleteBtn.dataset.templateId);
    return;
  }
});

load().catch((error) => toast(error.message));
