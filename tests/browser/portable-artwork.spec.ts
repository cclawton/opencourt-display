import { test, expect } from './fixture';

test('shows requested selection and separates pending, rejected and reported revisions', async ({ page, room }) => {
  await page.getByLabel('Choose what to show').selectOption('fixture-0');
  await page.getByRole('button', { name: 'Show on TV' }).click();
  await expect(page.getByText('Requested content:')).toContainText('Saturday Morning');
  await expect(page.getByText('Pending — waiting for the player to report revision 2.')).toBeVisible();
  room.report(1, 2);
  await page.reload();
  await expect(page.getByText('Failed — the player could not prepare revision 2.')).toBeVisible();
  await page.getByRole('button', { name: 'Refresh TV' }).click();
  await expect(page.getByText('Pending — waiting for the player to report revision 3.')).toBeVisible();
  room.report(3);
  await page.reload();
  await expect(page.getByText('Player reported revision 3 — screen not verified.')).toBeVisible();
});