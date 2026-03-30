# Members API Handler

## Overview

The Members API handler manages project member operations including adding, updating, removing, and listing project members with intelligent role history tracking.

## Endpoints

### Add Member
```http
POST /api/v1/projects/{projectId}/members
```

**Description**: Adds a new member to a project or creates a pending invite

**Request Body**:
```json
{
  "projectId": "string",
  "email": "user@example.com", 
  "role": "project:admin|project:editor|project:viewer",
  "globalRole": "global:member" // optional
}
```

**Response**:
```json
{
  "userId": "string",
  "projectId": "string", 
  "role": "string",
  "message": "Member added successfully"
}
```

**Features**:
- Validates role format and permissions
- Creates user if doesn't exist (pending invite)
- Sends invitation email
- Assigns global role if specified

---

### Update Member Role
```http
PATCH /api/v1/projects/{projectId}/members/{userId}
```

**Description**: Updates a member's role within a project

**Request Body**:
```json
{
  "role": "project:admin|project:editor|project:viewer"
}
```

**Response**:
```json
{
  "userId": "string",
  "projectId": "string",
  "role": "string", 
  "oldRole": "string",
  "message": "Member role updated successfully"
}
```

**Features**:
- **Role History Integration**: Clears pending automatic restoration
- **Admin Decision Respect**: Manual changes take precedence over plan-based restoration
- **Audit Trail**: Tracks all role changes
- **Validation**: Ensures only project:admin can change roles

---

### Delete Member
```http
DELETE /api/v1/projects/{projectId}/members/{userId}
```

**Description**: Removes a member from the project

**Response**:
```json
{
  "userId": "string",
  "projectId": "string",
  "message": "Member removed successfully"
}
```

**Features**:
- Validates admin permissions
- Prevents removal of last project admin
- Soft delete implementation
- Cleans up role history

---

### List Members
```http
GET /api/v1/projects/{projectId}/members
```

**Description**: Lists all members in a project with roles and status

**Response**:
```json
{
  "data": [
    {
      "userId": "string",
      "email": "user@example.com",
      "role": "project:admin",
      "isActive": true,
      "joinedAt": "2025-01-01T00:00:00Z"
    }
  ],
  "nextCursor": "string"
}
```

**Features**:
- Pagination support
- Includes role and membership status
- Shows join dates and activity status

## Role System

### Project Roles
- **`project:admin`**: Full project management, can manage members
- **`project:editor`**: Can edit workflows and credentials
- **`project:viewer`**: Read-only access to project resources

### Global Roles  
- **`global:admin`**: Full system access
- **`global:member`**: Standard user access

## Role History Integration

### Automatic Restoration
When plans expire/reactivate:
1. **Plan Expires**: User downgraded to `project:viewer`, original role stored
2. **Plan Reactivates**: User restored to original role automatically
3. **Manual Override**: Admin changes clear pending restoration

### Manual vs Automatic Changes
- **Manual Changes**: Admin role updates clear restoration history
- **Automatic Changes**: Plan expiration preserves restoration capability

## Security & Permissions

### Required Scopes
- `user:create` - Add members
- `user:update` - Update member roles  
- `user:delete` - Remove members
- `user:read` - List members

### Authorization Checks
- Only `project:admin` can manage members
- Users can only see projects they have access to
- Global admins can manage any project

## Error Handling

### Common Errors
- **400 Bad Request**: Invalid role format or missing fields
- **403 Forbidden**: Insufficient permissions
- **404 Not Found**: Project or user not found
- **409 Conflict**: Cannot remove last admin

### Error Response Format
```json
{
  "message": "User is not a member of this project",
  "statusCode": 404
}
```

## Dependencies

### Services
- `ProjectService` - Project management
- `UserService` - User management
- `UserManagementMailer` - Email notifications

### Repositories
- `ProjectRelationRepository` - Project memberships
- `ProjectRoleHistoryRepository` - Role history tracking
- `UserRepository` - User data
- `ProjectRepository` - Project data

## Implementation Details

### Key Features
1. **Smart Role History**: Distinguishes between manual and automatic role changes
2. **Email Integration**: Sends invitations and notifications
3. **Validation**: Comprehensive input validation and permission checks
4. **Audit Trail**: Complete tracking of all member operations

### Database Operations
- Uses TypeORM for database operations
- Transactional updates for data consistency
- Optimized queries with proper indexes

### Performance
- Efficient database queries with indexes
- Pagination for large member lists
- Cached role lookups where appropriate

## Testing

### Unit Tests
- Role validation logic
- Permission checking
- Error handling scenarios

### Integration Tests  
- End-to-end member management workflows
- Role history integration
- Email sending functionality

## Future Enhancements

### Planned Features
- Bulk member operations
- Member invitation expiration
- Advanced role permissions
- Member activity tracking

### API Versioning
- Backward compatibility maintained
- Version-specific behavior documentation
- Migration guides for breaking changes

---

**File Location**: `packages/cli/src/public-api/v1/handlers/members/members.handler.ts`
**Related Documentation**: [Project Role Restoration](../../../../../docs/project-role-restoration.md)
**API Specification**: `/handlers/members/spec/paths/`
