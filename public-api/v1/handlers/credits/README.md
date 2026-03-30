# Credits API Handler

## Overview

The Credits API handler manages credit operations including upgrades, purchases, balance tracking, and usage monitoring with real-time credit consumption and automatic plan integration.

## Endpoints

### Upgrade Plan
```http
POST /api/v1/plans/upgrade
```

**Description**: Upgrades to a new plan with credit allocation

**Request Body**:
```json
{
  "planId": "string",
  "projectId": "string", 
  "startDate": "2025-01-01",
  "endDate": "2025-12-31"
}
```

**Response**:
```json
{
  "projectId": "string",
  "planId": "string",
  "totalCredits": 10000,
  "allocatedCredits": 10000,
  "startDate": "2025-01-01T00:00:00Z",
  "endDate": "2025-12-31T23:59:59Z",
  "message": "Plan upgraded successfully"
}
```

**Features**:
- Date range validation
- Credit calculation based on plan cycle
- Automatic credit allocation
- Plan deactivation of previous active plan

---

### Get Credit Balance
```http
GET /api/v1/credits/balance?projectId={projectId}&userId={userId}
```

**Description**: Retrieves current credit balance for project or user

**Response**:
```json
{
  "projectId": "string",
  "userId": "string",
  "totalCredits": 10000,
  "usedCredits": 2500,
  "remainingCredits": 7500,
  "lastUpdated": "2025-01-01T12:00:00Z",
  "creditRate": 1.5,
  "projectedUsage": 3000
}
```

**Features**:
- Real-time balance information
- Usage statistics
- Credit rate information
- Usage projections

---

### Purchase Credits
```http
POST /api/v1/credits/purchase
```

**Description**: Purchases additional credits for a project or user

**Request Body**:
```json
{
  "projectId": "string",
  "userId": "string",
  "amount": 5000,
  "paymentMethod": "credit_card|paypal|bank_transfer",
  "paymentDetails": {
    "cardToken": "string",
    "billingAddress": {
      "line1": "string",
      "city": "string",
      "country": "string",
      "postalCode": "string"
    }
  },
  "description": "Additional credits for Q1"
}
```

**Response**:
```json
{
  "transactionId": "string",
  "projectId": "string",
  "amount": 5000,
  "paymentMethod": "credit_card",
  "status": "completed",
  "newBalance": 12500,
  "processedAt": "2025-01-01T12:00:00Z",
  "message": "Credits purchased successfully"
}
```

**Features**:
- Multiple payment methods
- Transaction tracking
- Atomic credit addition
- Payment processing integration

---

### Get Credit Usage History
```http
GET /api/v1/credits/usage?projectId={projectId}&startDate=2025-01-01&endDate=2025-01-31&limit=50
```

**Description**: Retrieves detailed credit usage history

**Response**:
```json
{
  "data": [
    {
      "id": "string",
      "executionId": "string",
      "nodeType": "n8n-nodes-base.httpRequest",
      "creditCost": 2.5,
      "executionTime": 1500,
      "status": "success",
      "createdAt": "2025-01-01T12:00:00Z"
    }
  ],
  "summary": {
    "totalCreditsUsed": 1250.5,
    "totalExecutions": 250,
    "averageCostPerExecution": 5.0,
    "mostUsedNodes": ["httpRequest", "webhook", "set"]
  },
  "nextCursor": "string"
}
```

**Features**:
- Detailed usage breakdown
- Execution-level tracking
- Usage statistics
- Pagination support

---

### Get Credit Transactions
```http
GET /api/v1/credits/transactions?projectId={projectId}&type=purchase&limit=20
```

**Description**: Retrieves credit transaction history

**Response**:
```json
{
  "data": [
    {
      "id": "string",
      "type": "purchase",
      "amount": 5000,
      "balanceAfter": 12500,
      "description": "Additional credits for Q1",
      "referenceId": "payment_transaction_id",
      "createdAt": "2025-01-01T12:00:00Z"
    }
  ],
  "nextCursor": "string"
}
```

**Features**:
- Transaction type filtering
- Balance tracking
- Reference linking
- Audit trail

## Credit System Architecture

### Credit Calculation
```typescript
interface CreditCalculation {
  nodeType: string;
  baseCost: number;
  executionTime: number;
  complexity: number;
  finalCost: number;
}

function calculateCreditCost(execution: WorkflowExecution): number {
  const nodeCosts = execution.nodes.map(node => 
    getNodeCost(node.type, node.executionTime)
  );
  return nodeCosts.reduce((sum, cost) => sum + cost, 0);
}
```

### Credit Types
- **Purchase Credits**: Bought by users
- **Plan Credits**: Included in subscription plans
- **Bonus Credits**: Promotional or compensation credits
- **Refund Credits**: Returned from failed executions

### Usage Tracking
- Real-time execution monitoring
- Node-level cost calculation
- Execution time consideration
- Complexity factor application

## Database Schema

### Credit Table
```sql
CREATE TABLE credit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  credit DOUBLE NOT NULL DEFAULT 0,
  usedCredit DOUBLE NOT NULL DEFAULT 0,
  startDate TIMESTAMP NOT NULL,
  endDate TIMESTAMP NOT NULL,
  projectId VARCHAR(255) NOT NULL,
  isActive BOOLEAN NOT NULL DEFAULT true,
  createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
```

### Credit Transactions Table
```sql
CREATE TABLE credit_transactions (
  id VARCHAR(36) PRIMARY KEY,
  userId VARCHAR(36) NOT NULL,
  projectId VARCHAR(36) NULL,
  amount INT NOT NULL,
  type ENUM('purchase', 'usage', 'bonus', 'refund') NOT NULL,
  balanceAfter INT NOT NULL,
  description TEXT,
  referenceId VARCHAR(36),
  createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
```

### Usage Logs Table
```sql
CREATE TABLE usage_logs (
  id VARCHAR(36) PRIMARY KEY,
  userId VARCHAR(36) NOT NULL,
  projectId VARCHAR(36) NOT NULL,
  executionId VARCHAR(36),
  nodeType VARCHAR(100) NOT NULL,
  creditCost DECIMAL(8,4) DEFAULT 0,
  executionTimeMs INT,
  status ENUM('success', 'failed', 'timeout') DEFAULT 'success',
  createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
```

## Security & Permissions

### Required Scopes
- `credit:read` - View credit information
- `credit:purchase` - Purchase credits
- `credit:manage` - Manage credit allocations

### Authorization Checks
- Users can only view their own credits
- Project admins can view project credits
- Global admins can manage all credits
- Payment method validation

## Error Handling

### Common Errors
- **400 Bad Request**: Invalid amount or payment details
- **402 Payment Required**: Payment processing failed
- **403 Forbidden**: Insufficient permissions
- **404 Not Found**: Project or user not found
- **409 Conflict**: Duplicate transaction

### Error Response Format
```json
{
  "message": "Insufficient credits for execution",
  "statusCode": 402,
  "details": {
    "required": 5.0,
    "available": 2.5,
    "shortfall": 2.5
  }
}
```

## Dependencies

### Services
- `PlanUsageTrackingService` - Real-time usage monitoring
- `PlanExpirationService` - Credit suspension on expiration
- Payment processing services

### Repositories
- `CreditRepository` - Credit data management
- `PlanRepository` - Plan information
- `ProjectRepository` - Project validation

## Integration Services

### Payment Processing
- Stripe integration
- PayPal support
- Bank transfer handling
- Refund processing

### Usage Monitoring
- Real-time execution tracking
- Credit consumption calculation
- Low credit warnings
- Usage pattern analysis

## Implementation Details

### Credit Allocation Algorithm
```typescript
async allocateCredits(projectId: string, amount: number, type: CreditType) {
  const currentCredit = await creditRepository.findActiveByProjectId(projectId);
  const newBalance = currentCredit.credit + amount;
  
  await creditRepository.update(projectId, { credit: newBalance });
  await transactionRepository.create({
    projectId,
    amount,
    type,
    balanceAfter: newBalance
  });
}
```

### Usage Tracking
- Execution event listeners
- Real-time credit deduction
- Failed execution refunds
- Usage analytics

## Testing

### Unit Tests
- Credit calculation logic
- Payment processing validation
- Error handling scenarios
- Transaction integrity

### Integration Tests
- End-to-end purchase workflows
- Usage tracking accuracy
- Payment gateway integration
- Credit balance consistency

## Future Enhancements

### Planned Features
- Credit sharing between projects
- Advanced usage analytics
- Predictive credit recommendations
- Custom credit pricing tiers
- Credit marketplace

### API Extensions
- GET /credits/analytics - Usage analytics
- POST /credits/transfer - Transfer credits between projects
- GET /credits/rates - Current pricing information
- POST /credits/subscription - Set up recurring purchases

---

**File Location**: `packages/cli/src/public-api/v1/handlers/credits/credits.handler.ts`
**Related Documentation**: [Project Role Restoration](../../../../../docs/project-role-restoration.md)
**API Specification**: `/handlers/credits/spec/paths/`
