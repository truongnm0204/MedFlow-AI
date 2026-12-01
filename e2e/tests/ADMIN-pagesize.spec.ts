import {
  expect,
  request as playwrightRequest,
  test,
  type APIRequestContext,
  type Page,
} from '@playwright/test';

/**
 * ADMIN-pagesize smoke — hospital_admin mở các catalog admin lớn.
 *
 * Bug gốc: FE gọi `pageSize=200` trong khi backend chặn PageSize ở 1..100, khiến
 * trang hiện "PageSize phải từ 1 đến 100" / "Kích thước trang phải từ 1 đến 100".
 * Fix: helper `fetchAllPages` gọi lần lượt các trang `pageSize=100`.
 *
 * Spec này chỉ đọc (không ghi DB), nên an toàn với `medflow_e2e`.
 */

const API_URL = (process.env.E2E_API_URL ?? 'http://localhost:5168').replace(/\/+$/, '');
const DEMO_PASSWORD = 'Demo@12345';
const ADMIN_EMAIL = 'hospital_admin01@medflow.test';

interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  user: Record<string, unknown>;
}

// Each catalog page is identified by a stable anchor that actually renders:
// - slots has no heading; the data table region is labelled "Danh sách khung giờ khám".
// - rooms/pricing/staff render an <h1> with these exact titles.
type PageAnchor = { by: 'heading' | 'region'; name: RegExp };

const PAGES: ReadonlyArray<{
  label: string;
  path: string;
  api: string;
  anchor: PageAnchor;
}> = [
  {
    label: 'Quản lý khung giờ khám',
    path: '/admin/slots',
    api: '/api/v1/admin/examination-slots',
    anchor: { by: 'region', name: /Danh sách khung giờ khám/ },
  },
  {
    label: 'Danh mục buồng khám',
    path: '/admin/rooms',
    api: '/api/v1/admin/rooms',
    anchor: { by: 'heading', name: /Danh mục Buồng khám/ },
  },
  {
    label: 'Bảng giá dịch vụ',
    path: '/admin/pricing',
    api: '/api/v1/admin/service-prices',
    anchor: { by: 'heading', name: /Bảng giá & Biểu phí Dịch vụ Khám Ngoại trú/ },
  },
  {
    label: 'Tài khoản nhân sự',
    path: '/admin/staff',
    api: '/api/v1/admin/staff',
    anchor: { by: 'heading', name: /Tài khoản nhân sự/ },
  },
];

async function loginAdmin(api: APIRequestContext): Promise<LoginResponse> {
  const response = await api.post(`${API_URL}/api/v1/auth/login`, {
    data: { email: ADMIN_EMAIL, password: DEMO_PASSWORD },
  });
  if (!response.ok()) {
    throw new Error(
      `Login failed for ${ADMIN_EMAIL} (${response.status()}): ${await response.text()}`,
    );
  }
  return (await response.json()) as LoginResponse;
}

async function seedAdminSession(page: Page, session: LoginResponse): Promise<void> {
  await page.addInitScript(({ accessToken, refreshToken, user }) => {
    localStorage.setItem('medflow.access_token', accessToken);
    localStorage.setItem('medflow.refresh_token', refreshToken);
    localStorage.setItem(
      'medflow.auth',
      JSON.stringify({
        state: { user, accessToken, refreshToken, sessionEpoch: 0 },
        version: 0,
      }),
    );
  }, session);
}

test.describe('ADMIN catalog pageSize (hospital_admin)', () => {
  let api: APIRequestContext;

  test.beforeAll(async () => {
    api = await playwrightRequest.newContext();
  });

  test.afterAll(async () => {
    await api.dispose();
  });

  test('các trang catalog admin tải bằng pageSize=100 và không có lỗi pageSize', async ({
    page,
  }) => {
    const session = await loginAdmin(api);
    await seedAdminSession(page, session);

    for (const target of PAGES) {
      const listResponse = page.waitForResponse(
        (res) =>
          res.url().includes(`${target.api}?`) &&
          new URL(res.url()).searchParams.get('page') === '1',
      );

      await page.goto(target.path);

      const response = await listResponse;
      const url = new URL(response.url());
      expect(url.searchParams.get('pageSize'), `${target.label} phải gọi pageSize=100`).toBe('100');
      expect(response.status(), `${target.label} không được trả lỗi phân trang`).toBe(200);

      const anchor =
        target.anchor.by === 'heading'
          ? page.getByRole('heading', { name: target.anchor.name }).first()
          : page.getByRole('region', { name: target.anchor.name }).first();
      await expect(anchor).toBeVisible();

      await expect(page.locator('[data-testid="toast-error"]')).toHaveCount(0);
      await expect(page.getByText(/PageSize phải|Kích thước trang phải từ 1 đến 100/)).toHaveCount(
        0,
      );
    }
  });
});
