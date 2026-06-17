const http = require("http");
const fs = require("fs");
const path = require("path");
const { URL } = require("url");

const PORT = Number(process.env.PORT || 5192);
const ROOT = path.resolve(__dirname, "..");
const FRONTEND_DIR = path.join(ROOT, "frontend");
const DATA_FILE = path.join(__dirname, "data.json");

const STATUS_LABELS = {
  quote_pending: "待报价",
  pending_approval: "待审批",
  approved: "已审批",
  ordered: "已下单",
  partially_received: "部分收货",
  received: "已收货",
  exception: "有异常",
  rejected: "已驳回"
};

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8"
};

function readStore() {
  return JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
}

function writeStore(store) {
  fs.writeFileSync(DATA_FILE, `${JSON.stringify(store, null, 2)}\n`, "utf8");
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(body);
}

function sendError(res, statusCode, message, details) {
  sendJson(res, statusCode, { error: message, details });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) {
        reject(new Error("请求内容过大"));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!body) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(body));
      } catch (error) {
        reject(new Error("请求体不是有效 JSON"));
      }
    });
    req.on("error", reject);
  });
}

function nextId(store, key, prefix) {
  store.counters[key] = (store.counters[key] || 0) + 1;
  return `${prefix}-${String(store.counters[key]).padStart(3, "0")}`;
}

function todayStamp() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}${m}${d}`;
}

function addEvent(store, targetType, targetId, message) {
  store.events.unshift({
    id: nextId(store, "event", "evt"),
    targetType,
    targetId,
    message,
    createdAt: new Date().toISOString()
  });
  store.events = store.events.slice(0, 60);
}

function requireFields(payload, fields) {
  const missing = fields.filter((field) => payload[field] === undefined || payload[field] === null || payload[field] === "");
  if (missing.length) {
    return `缺少字段：${missing.join("、")}`;
  }
  return "";
}

function findRequest(store, requestId) {
  return store.requests.find((request) => request.id === requestId);
}

function findOrder(store, orderId) {
  return store.orders.find((order) => order.id === orderId);
}

function supplierById(store, supplierId) {
  return store.suppliers.find((supplier) => supplier.id === supplierId);
}

function quoteTotal(request, quote) {
  return Number(request.quantity) * Number(quote.unitPrice);
}

function decorateRequest(store, request) {
  const quotes = store.quotes
    .filter((quote) => quote.requestId === request.id)
    .map((quote) => ({
      ...quote,
      supplier: supplierById(store, quote.supplierId),
      totalAmount: quoteTotal(request, quote)
    }));
  const selectedQuote = quotes.find((quote) => quote.id === request.selectedQuoteId) || null;
  const approvals = store.approvals.filter((approval) => approval.requestId === request.id);
  const order = request.orderId ? store.orders.find((item) => item.id === request.orderId) : null;
  return {
    ...request,
    statusLabel: STATUS_LABELS[request.status] || request.status,
    quotes,
    selectedQuote,
    approvals,
    order
  };
}

function decorateOrder(store, order) {
  const request = findRequest(store, order.requestId);
  const supplier = supplierById(store, order.supplierId);
  return {
    ...order,
    request,
    supplier,
    receipts: store.receipts.filter((receipt) => receipt.orderId === order.id),
    exceptions: store.exceptions.filter((item) => item.orderId === order.id)
  };
}

function buildStats(store) {
  const amountByStatus = store.requests.reduce((acc, request) => {
    const selected = store.quotes.find((quote) => quote.id === request.selectedQuoteId);
    const amount = selected ? quoteTotal(request, selected) : 0;
    acc[request.status] = (acc[request.status] || 0) + amount;
    return acc;
  }, {});
  const pendingApproval = store.requests.filter((request) => request.status === "pending_approval").length;
  const pendingReceive = store.orders.filter((order) => ["ordered", "partially_received"].includes(order.status)).length;
  const exceptionCount = store.exceptions.filter((item) => item.status === "open").length;
  const orderedAmount = store.orders.reduce((sum, order) => sum + Number(order.totalAmount), 0);
  return {
    totalRequests: store.requests.length,
    pendingApproval,
    pendingReceive,
    exceptionCount,
    orderedAmount,
    amountByStatus
  };
}

function userTemplates(store, requester) {
  return store.templates
    .filter((template) => template.creator === requester)
    .sort((a, b) => new Date(b.lastUsedAt) - new Date(a.lastUsedAt));
}

function bootstrap(store) {
  return {
    departments: store.departments,
    suppliers: store.suppliers,
    requests: store.requests.map((request) => decorateRequest(store, request)),
    orders: store.orders.map((order) => decorateOrder(store, order)),
    events: store.events,
    stats: buildStats(store),
    statusLabels: STATUS_LABELS,
    templates: store.templates
  };
}

function canCreateOrder(store, request) {
  const selected = store.quotes.find((quote) => quote.id === request.selectedQuoteId);
  if (!selected) {
    return false;
  }
  const approvals = store.approvals.filter((approval) => approval.requestId === request.id);
  const total = quoteTotal(request, selected);
  const requiredRoles = total >= 5000 ? ["部门负责人", "财务审核"] : ["部门负责人"];
  return requiredRoles.every((role) => approvals.some((approval) => approval.role === role && approval.decision === "approved"));
}

function createOrderIfReady(store, request) {
  if (request.orderId || !canCreateOrder(store, request)) {
    return null;
  }
  const selected = store.quotes.find((quote) => quote.id === request.selectedQuoteId);
  const orderId = nextId(store, "order", "po");
  const order = {
    id: orderId,
    orderNo: `PO-${todayStamp()}-${String(store.counters.order).padStart(3, "0")}`,
    requestId: request.id,
    supplierId: selected.supplierId,
    quantity: Number(request.quantity),
    unitPrice: Number(selected.unitPrice),
    totalAmount: quoteTotal(request, selected),
    receivedQuantity: 0,
    status: "ordered",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  request.orderId = order.id;
  request.status = "ordered";
  request.updatedAt = new Date().toISOString();
  store.orders.unshift(order);
  addEvent(store, "order", order.id, `采购单 ${order.orderNo} 已生成`);
  return order;
}

function serveStatic(req, res, pathname) {
  const safePath = pathname === "/" ? "/index.html" : pathname;
  const filePath = path.normalize(path.join(FRONTEND_DIR, safePath));
  if (!filePath.startsWith(FRONTEND_DIR)) {
    sendError(res, 403, "禁止访问该路径");
    return;
  }
  fs.readFile(filePath, (error, content) => {
    if (error) {
      sendError(res, 404, "文件不存在");
      return;
    }
    res.writeHead(200, { "Content-Type": MIME_TYPES[path.extname(filePath)] || "text/plain; charset=utf-8" });
    res.end(content);
  });
}

async function handleApi(req, res, pathname) {
  const store = readStore();

  if (req.method === "GET" && pathname === "/api/bootstrap") {
    sendJson(res, 200, bootstrap(store));
    return;
  }

  if (req.method === "POST" && pathname === "/api/requests") {
    const payload = await readBody(req);
    const missing = requireFields(payload, ["itemName", "category", "department", "requester", "quantity", "budget", "neededDate", "reason"]);
    if (missing) {
      sendError(res, 400, missing);
      return;
    }
    const requestId = nextId(store, "request", "req");
    let templateName = null;
    if (payload.templateId) {
      const template = store.templates.find((t) => t.id === payload.templateId);
      if (!template) {
        sendError(res, 404, "模板不存在");
        return;
      }
      if (template.creator !== payload.requester) {
        sendError(res, 403, "只能使用本人创建的模板");
        return;
      }
      templateName = template.name;
      template.lastUsedAt = new Date().toISOString();
    }
    const request = {
      id: requestId,
      requestNo: `PR-${todayStamp()}-${String(store.counters.request).padStart(3, "0")}`,
      itemName: String(payload.itemName).trim(),
      category: String(payload.category).trim(),
      department: String(payload.department).trim(),
      requester: String(payload.requester).trim(),
      quantity: Number(payload.quantity),
      budget: Number(payload.budget),
      neededDate: String(payload.neededDate),
      reason: String(payload.reason).trim(),
      status: "quote_pending",
      selectedQuoteId: null,
      orderId: null,
      templateName,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    if (!Number.isFinite(request.quantity) || request.quantity <= 0 || !Number.isFinite(request.budget) || request.budget <= 0) {
      sendError(res, 400, "数量和预算必须大于 0");
      return;
    }
    store.requests.unshift(request);
    const eventMsg = templateName
      ? `${request.requester} 基于模板「${templateName}」提交采购申请 ${request.requestNo}`
      : `${request.requester} 提交采购申请 ${request.requestNo}`;
    addEvent(store, "request", request.id, eventMsg);
    writeStore(store);
    sendJson(res, 201, bootstrap(store));
    return;
  }

  const quoteMatch = pathname.match(/^\/api\/requests\/([^/]+)\/quotes$/);
  if (req.method === "POST" && quoteMatch) {
    const request = findRequest(store, quoteMatch[1]);
    if (!request) {
      sendError(res, 404, "采购申请不存在");
      return;
    }
    if (!["quote_pending", "pending_approval", "rejected"].includes(request.status)) {
      sendError(res, 409, "当前状态不能追加报价");
      return;
    }
    const payload = await readBody(req);
    const missing = requireFields(payload, ["supplierId", "unitPrice", "leadDays", "warranty"]);
    if (missing) {
      sendError(res, 400, missing);
      return;
    }
    const supplier = supplierById(store, payload.supplierId);
    if (!supplier) {
      sendError(res, 400, "供应商不存在");
      return;
    }
    const quote = {
      id: nextId(store, "quote", "quo"),
      requestId: request.id,
      supplierId: supplier.id,
      unitPrice: Number(payload.unitPrice),
      leadDays: Number(payload.leadDays),
      warranty: String(payload.warranty).trim(),
      note: String(payload.note || "").trim(),
      createdAt: new Date().toISOString()
    };
    if (!Number.isFinite(quote.unitPrice) || quote.unitPrice <= 0 || !Number.isFinite(quote.leadDays) || quote.leadDays <= 0) {
      sendError(res, 400, "报价单价和交付天数必须大于 0");
      return;
    }
    request.status = "quote_pending";
    request.updatedAt = new Date().toISOString();
    store.quotes.unshift(quote);
    addEvent(store, "request", request.id, `${supplier.name} 为 ${request.requestNo} 提交报价`);
    writeStore(store);
    sendJson(res, 201, bootstrap(store));
    return;
  }

  const selectQuoteMatch = pathname.match(/^\/api\/requests\/([^/]+)\/select-quote$/);
  if (req.method === "POST" && selectQuoteMatch) {
    const request = findRequest(store, selectQuoteMatch[1]);
    if (!request) {
      sendError(res, 404, "采购申请不存在");
      return;
    }
    const payload = await readBody(req);
    const quote = store.quotes.find((item) => item.id === payload.quoteId && item.requestId === request.id);
    if (!quote) {
      sendError(res, 400, "报价不存在或不属于该申请");
      return;
    }
    request.selectedQuoteId = quote.id;
    request.status = "pending_approval";
    request.updatedAt = new Date().toISOString();
    store.approvals = store.approvals.filter((approval) => approval.requestId !== request.id);
    const supplier = supplierById(store, quote.supplierId);
    addEvent(store, "request", request.id, `${request.requestNo} 选定 ${supplier.name} 报价，进入审批`);
    writeStore(store);
    sendJson(res, 200, bootstrap(store));
    return;
  }

  const approveMatch = pathname.match(/^\/api\/requests\/([^/]+)\/approve$/);
  if (req.method === "POST" && approveMatch) {
    const request = findRequest(store, approveMatch[1]);
    if (!request) {
      sendError(res, 404, "采购申请不存在");
      return;
    }
    if (request.status !== "pending_approval") {
      sendError(res, 409, "只有待审批申请可以处理审批");
      return;
    }
    const payload = await readBody(req);
    const missing = requireFields(payload, ["role", "approver", "decision"]);
    if (missing) {
      sendError(res, 400, missing);
      return;
    }
    const decision = payload.decision === "rejected" ? "rejected" : "approved";
    store.approvals = store.approvals.filter((approval) => !(approval.requestId === request.id && approval.role === payload.role));
    const approval = {
      id: nextId(store, "approval", "apr"),
      requestId: request.id,
      role: String(payload.role).trim(),
      approver: String(payload.approver).trim(),
      decision,
      note: String(payload.note || "").trim(),
      createdAt: new Date().toISOString()
    };
    store.approvals.push(approval);
    if (decision === "rejected") {
      request.status = "rejected";
      request.updatedAt = new Date().toISOString();
      addEvent(store, "request", request.id, `${approval.role} 驳回 ${request.requestNo}`);
    } else {
      addEvent(store, "request", request.id, `${approval.role} 通过 ${request.requestNo}`);
      createOrderIfReady(store, request);
    }
    writeStore(store);
    sendJson(res, 200, bootstrap(store));
    return;
  }

  const receiveMatch = pathname.match(/^\/api\/orders\/([^/]+)\/receive$/);
  if (req.method === "POST" && receiveMatch) {
    const order = findOrder(store, receiveMatch[1]);
    if (!order) {
      sendError(res, 404, "采购单不存在");
      return;
    }
    if (!["ordered", "partially_received"].includes(order.status)) {
      sendError(res, 409, "当前采购单不能继续收货");
      return;
    }
    const payload = await readBody(req);
    const missing = requireFields(payload, ["quantity", "inspector"]);
    if (missing) {
      sendError(res, 400, missing);
      return;
    }
    const quantity = Number(payload.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      sendError(res, 400, "收货数量必须大于 0");
      return;
    }
    if (order.receivedQuantity + quantity > order.quantity) {
      sendError(res, 409, "收货数量不能超过采购数量");
      return;
    }
    const receipt = {
      id: nextId(store, "receipt", "rec"),
      orderId: order.id,
      quantity,
      inspector: String(payload.inspector).trim(),
      note: String(payload.note || "").trim(),
      createdAt: new Date().toISOString()
    };
    store.receipts.unshift(receipt);
    order.receivedQuantity += quantity;
    order.status = order.receivedQuantity === order.quantity ? "received" : "partially_received";
    order.updatedAt = new Date().toISOString();
    const request = findRequest(store, order.requestId);
    request.status = order.status;
    request.updatedAt = new Date().toISOString();
    addEvent(store, "order", order.id, `${order.orderNo} 收货 ${quantity} 件`);
    writeStore(store);
    sendJson(res, 200, bootstrap(store));
    return;
  }

  const exceptionMatch = pathname.match(/^\/api\/orders\/([^/]+)\/exception$/);
  if (req.method === "POST" && exceptionMatch) {
    const order = findOrder(store, exceptionMatch[1]);
    if (!order) {
      sendError(res, 404, "采购单不存在");
      return;
    }
    const payload = await readBody(req);
    const missing = requireFields(payload, ["type", "description", "owner"]);
    if (missing) {
      sendError(res, 400, missing);
      return;
    }
    const exception = {
      id: nextId(store, "exception", "exp"),
      orderId: order.id,
      type: String(payload.type).trim(),
      description: String(payload.description).trim(),
      owner: String(payload.owner).trim(),
      status: "open",
      createdAt: new Date().toISOString()
    };
    store.exceptions.unshift(exception);
    order.status = "exception";
    order.updatedAt = new Date().toISOString();
    const request = findRequest(store, order.requestId);
    request.status = "exception";
    request.updatedAt = new Date().toISOString();
    addEvent(store, "order", order.id, `${order.orderNo} 登记异常：${exception.type}`);
    writeStore(store);
    sendJson(res, 201, bootstrap(store));
    return;
  }

  if (req.method === "GET" && pathname === "/api/templates") {
    const parsedUrl = new URL(req.url, `http://${req.headers.host}`);
    const requester = parsedUrl.searchParams.get("requester");
    if (!requester) {
      sendError(res, 400, "缺少 requester 参数");
      return;
    }
    sendJson(res, 200, userTemplates(store, requester));
    return;
  }

  if (req.method === "POST" && pathname === "/api/templates") {
    const payload = await readBody(req);
    const missing = requireFields(payload, ["name", "itemName", "category", "department", "requester", "quantity", "budget", "reason"]);
    if (missing) {
      sendError(res, 400, missing);
      return;
    }
    const name = String(payload.name).trim();
    const requester = String(payload.requester).trim();
    const duplicate = store.templates.find(
      (template) => template.name === name && template.creator === requester
    );
    if (duplicate) {
      sendError(res, 409, `模板名称「${name}」已存在`);
      return;
    }
    const templateId = nextId(store, "template", "tpl");
    const template = {
      id: templateId,
      name,
      itemName: String(payload.itemName).trim(),
      category: String(payload.category).trim(),
      department: String(payload.department).trim(),
      quantity: Number(payload.quantity),
      budget: Number(payload.budget),
      reason: String(payload.reason).trim(),
      creator: requester,
      lastUsedAt: new Date().toISOString(),
      createdAt: new Date().toISOString()
    };
    if (!Number.isFinite(template.quantity) || template.quantity <= 0 || !Number.isFinite(template.budget) || template.budget <= 0) {
      sendError(res, 400, "数量和预算必须大于 0");
      return;
    }
    store.templates.unshift(template);
    addEvent(store, "template", template.id, `${requester} 创建模板「${name}」`);
    writeStore(store);
    sendJson(res, 201, template);
    return;
  }

  const deleteTemplateMatch = pathname.match(/^\/api\/templates\/([^/]+)$/);
  if (req.method === "DELETE" && deleteTemplateMatch) {
    const payload = await readBody(req).catch(() => ({}));
    const requester = String(payload.requester || "").trim();
    const template = store.templates.find((t) => t.id === deleteTemplateMatch[1]);
    if (!template) {
      sendError(res, 404, "模板不存在");
      return;
    }
    if (!requester || template.creator !== requester) {
      sendError(res, 403, "只能删除本人创建的模板");
      return;
    }
    store.templates = store.templates.filter((t) => t.id !== template.id);
    addEvent(store, "template", template.id, `删除模板「${template.name}」`);
    writeStore(store);
    sendJson(res, 200, { success: true });
    return;
  }

  const useTemplateMatch = pathname.match(/^\/api\/templates\/([^/]+)\/use$/);
  if (req.method === "POST" && useTemplateMatch) {
    const payload = await readBody(req).catch(() => ({}));
    const requester = String(payload.requester || "").trim();
    const template = store.templates.find((t) => t.id === useTemplateMatch[1]);
    if (!template) {
      sendError(res, 404, "模板不存在");
      return;
    }
    if (!requester || template.creator !== requester) {
      sendError(res, 403, "只能使用本人创建的模板");
      return;
    }
    template.lastUsedAt = new Date().toISOString();
    writeStore(store);
    sendJson(res, 200, template);
    return;
  }

  sendError(res, 404, "接口不存在");
}

const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (parsedUrl.pathname.startsWith("/api/")) {
      await handleApi(req, res, parsedUrl.pathname);
      return;
    }
    serveStatic(req, res, parsedUrl.pathname);
  } catch (error) {
    sendError(res, 500, error.message || "服务异常");
  }
});

server.listen(PORT, () => {
  console.log(`rw-procure running at http://localhost:${PORT}`);
});
