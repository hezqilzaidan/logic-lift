import type { Project } from '@/lib/types';
import { payrollProject } from './payroll';
import { portalProject } from './portal';
import { posProject } from './pos';

export { posProject, portalProject, payrollProject };

export const CUSTOM_PROJECT_ID = 'custom';

export const builtinProjects: Project[] = [posProject, portalProject, payrollProject];

/** Starter content for the custom workspace so the editor is never an empty void. */
export const customStarter = `<?php
// Paste or upload your own legacy code. This sample shows what LogicLift looks for.
function shipping_fee($weight, $express) {
    $fee = 4.50;
    if ($weight > 20) {
        $fee = $fee + ($weight - 20) * 0.75;
    }
    if ($express == 'yes') {
        $fee = $fee * 2;
    }
    return round($fee, 2);
}

$order_id = $_GET['order'];
$result = mysql_query("SELECT * FROM shipments WHERE order_id = " . $order_id);
`;

export function emptyCustomProject(): Project {
  return {
    id: CUSTOM_PROJECT_ID,
    name: 'Custom Workspace',
    stack: 'Upload or paste',
    builtin: false,
    description: {
      en: 'Your own legacy files. Stored only in this browser.',
      id: 'File legacy Anda sendiri. Hanya disimpan di browser ini.',
    },
    files: [{ path: 'pasted.php', language: 'php', content: customStarter }],
  };
}
