import type { Project } from '@/lib/types';

const runPayrollPy = String.raw`#!/usr/bin/env python
# Monthly payroll batch. Run from cron: python run_payroll.py 2015-06 30
import sys
import MySQLdb
from tax_calc import net_pay
from overtime import overtime_pay, attendance_bonus, meal_allowance
from export_csv import build_row, export_payslips, archive_export

DB_PASSWORD = 'hr_r00t_pw'
MIN_NET_PAY = 1200
total_processed = 0
errors = []


def load_adjustments(db, emp_id, period):
    cur = db.cursor()
    cur.execute("SELECT kind, amount_expr FROM adjustments WHERE emp_id = '%s' AND period = '%s'" % (emp_id, period))
    return cur.fetchall()


def apply_adjustments(gross, adjustments):
    # amount_expr is typed by HR into the admin screen, e.g. "150" or "0.02 * 5200"
    for adj in adjustments:
        amount = eval(adj['amount_expr'])
        if adj['kind'] == 'bonus':
            gross = gross + amount
        elif adj['kind'] == 'deduction':
            gross = gross - amount
    return gross


def gross_pay(emp, days_in_month):
    base = float(emp['base_salary'])
    days = int(emp['days_present'])
    # pro-rate salary for partial months
    prorated = base * days / days_in_month
    gross = prorated
    gross = gross + overtime_pay(base, emp['ot_minutes'], emp['holiday_minutes'])
    gross = gross + attendance_bonus(days, days_in_month)
    gross = gross + meal_allowance(days)
    return round(gross, 2)


def process_employee(db, emp, period, days_in_month):
    global total_processed
    gross = gross_pay(emp, days_in_month)
    adjustments = load_adjustments(db, emp['id'], period)
    gross = apply_adjustments(gross, adjustments)
    pay = net_pay(gross, float(emp['base_salary']), emp['grade'])
    # minimum net pay guarantee for permanent staff
    if pay['net'] < MIN_NET_PAY and emp['grade'] != 'contract':
        print "WARNING: net pay below minimum for", emp['name']
        pay['net'] = MIN_NET_PAY
    total_processed = total_processed + 1
    return pay


def main():
    period = sys.argv[1]
    days_in_month = int(sys.argv[2])
    db = MySQLdb.connect(host='10.0.8.3', user='hr_batch', passwd=DB_PASSWORD, db='hr')
    cur = db.cursor(MySQLdb.cursors.DictCursor)
    cur.execute("SELECT id, name, grade, base_salary, days_present, ot_minutes, holiday_minutes FROM employees WHERE active = 1")
    rows = []
    for emp in cur.fetchall():
        try:
            pay = process_employee(db, emp, period, days_in_month)
            rows.append(build_row(emp, pay))
        except Exception, e:
            print "ERROR processing employee", emp['id'], e
            errors.append(emp['id'])
    path = export_payslips(period, rows)
    archive_export(path)
    print "Processed %d employees, %d errors" % (total_processed, len(errors))


if __name__ == '__main__':
    main()
`;

const taxCalcPy = String.raw`# -*- coding: utf-8 -*-
# Income tax + statutory deductions. Brackets last updated FY2014.

TAX_FREE_ALLOWANCE = 4500
PENSION_RATE = 0.05
PENSION_CAP = 400
HEALTH_FLAT = 150


def annual_tax(annual_income):
    taxable = annual_income - TAX_FREE_ALLOWANCE * 12
    if taxable <= 0:
        return 0
    tax = 0
    # progressive brackets: 5% / 15% / 25% / 30%
    if taxable > 500000:
        tax = tax + (taxable - 500000) * 0.30
        taxable = 500000
    if taxable > 250000:
        tax = tax + (taxable - 250000) * 0.25
        taxable = 250000
    if taxable > 50000:
        tax = tax + (taxable - 50000) * 0.15
        taxable = 50000
    tax = tax + taxable * 0.05
    return tax


def monthly_tax(gross_monthly):
    yearly = annual_tax(gross_monthly * 12)
    return round(yearly / 12.0, 2)


def pension_contribution(base_salary):
    # 5% of base salary, capped at 400 per month
    amount = base_salary * PENSION_RATE
    if amount > PENSION_CAP:
        amount = PENSION_CAP
    return round(amount, 2)


def health_deduction(grade):
    if grade == 'contract':
        return 0
    if grade in ('manager', 'director'):
        return HEALTH_FLAT * 2
    return HEALTH_FLAT


def net_pay(gross, base_salary, grade):
    tax = monthly_tax(gross)
    pension = pension_contribution(base_salary)
    health = health_deduction(grade)
    net = gross - tax - pension - health
    return {'gross': round(gross, 2), 'tax': tax, 'pension': pension, 'health': health, 'net': round(net, 2)}
`;

const overtimePy = String.raw`# Overtime and allowance rules agreed with the union in 2011.

STANDARD_HOURS = 173.0
OT_MULTIPLIER = 1.5
OT_HOLIDAY_MULTIPLIER = 2.0
MAX_OT_HOURS = 60


def hourly_rate(base_salary):
    return base_salary / STANDARD_HOURS


def billable_ot_hours(ot_minutes):
    # only whole 30-minute blocks count -- do not "fix" the integer division
    blocks = int(ot_minutes) / 30
    hours = blocks / 2.0
    if hours > MAX_OT_HOURS:
        hours = MAX_OT_HOURS
    return hours


def overtime_pay(base_salary, ot_minutes, holiday_minutes):
    rate = hourly_rate(base_salary)
    normal_hours = billable_ot_hours(ot_minutes)
    holiday_hours = billable_ot_hours(holiday_minutes)
    pay = normal_hours * rate * OT_MULTIPLIER
    pay = pay + holiday_hours * rate * OT_HOLIDAY_MULTIPLIER
    return round(pay, 2)


def attendance_bonus(days_present, days_in_month):
    # full attendance earns 250; up to 2 days absent earns 100; otherwise nothing
    absent = days_in_month - days_present
    if absent == 0:
        return 250
    if absent <= 2:
        return 100
    return 0


def meal_allowance(days_present):
    # 12.50 per day, paid per completed 5-day week only
    weeks = int(days_present) / 5
    return weeks * 5 * 12.50


def night_shift_premium(hours):
    # dropped in the 2013 agreement, kept "just in case"
    if hours > 40:
        return 40 * 3.75
    return hours * 3.75
`;

const exportCsvPy = String.raw`# CSV export for the bank upload + payslip archive.
import csv
import os

EXPORT_DIR = '/var/payroll/exports'
SMTP_PASSWORD = 'payroll2015!'


def format_amount(value):
    return '%.2f' % value


def build_row(emp, pay):
    return [emp['id'], emp['name'], emp['grade'], format_amount(pay['gross']), format_amount(pay['tax']), format_amount(pay['net'])]


def export_payslips(period, rows):
    path = EXPORT_DIR + '/payroll_' + period + '.csv'
    f = open(path, 'wb')
    writer = csv.writer(f)
    writer.writerow(['id', 'name', 'grade', 'gross', 'tax', 'net'])
    for row in rows:
        writer.writerow(row)
    f.close()
    print "Exported %d payslips to %s" % (len(rows), path)
    return path


def archive_export(path):
    # period comes straight from the command line
    os.system('gzip -f ' + path)
`;

export const payrollProject: Project = {
  id: 'payroll-py2',
  name: 'Payroll Batch Engine',
  stack: 'Python 2 Legacy',
  builtin: true,
  description: {
    en: 'Monthly payroll batch run from cron: gross pay, overtime, progressive tax, deductions and CSV export. Python 2 with print statements, integer division and eval().',
    id: 'Batch penggajian bulanan dari cron: gaji kotor, lembur, pajak progresif, potongan, dan ekspor CSV. Python 2 dengan pernyataan print, pembagian integer, dan eval().',
  },
  files: [
    { path: 'run_payroll.py', language: 'python', content: runPayrollPy },
    { path: 'tax_calc.py', language: 'python', content: taxCalcPy },
    { path: 'overtime.py', language: 'python', content: overtimePy },
    { path: 'export_csv.py', language: 'python', content: exportCsvPy },
  ],
  scenarios: [
    {
      file: 'overtime.py',
      functionName: 'billable_ot_hours',
      kind: 'edge',
      name: { en: '89 overtime minutes count as 2 blocks = 1.0 hour', id: '89 menit lembur dihitung 2 blok = 1,0 jam' },
      args: [89],
    },
    {
      file: 'overtime.py',
      functionName: 'billable_ot_hours',
      kind: 'edge',
      name: { en: 'Overtime is capped at 60 hours', id: 'Lembur dibatasi maksimal 60 jam' },
      args: [5000],
    },
    {
      file: 'overtime.py',
      functionName: 'overtime_pay',
      kind: 'normal',
      name: { en: 'Weekday plus holiday overtime on a 5,190 salary', id: 'Lembur hari kerja dan hari libur dengan gaji 5.190' },
      args: [5190, 400, 125],
    },
    {
      file: 'overtime.py',
      functionName: 'attendance_bonus',
      kind: 'edge',
      name: { en: 'Two days absent still earns the reduced bonus', id: 'Absen dua hari masih mendapat bonus yang dikurangi' },
      args: [20, 22],
    },
    {
      file: 'overtime.py',
      functionName: 'meal_allowance',
      kind: 'edge',
      name: { en: '19 days present pays for 3 full weeks only', id: '19 hari hadir hanya dibayar untuk 3 minggu penuh' },
      args: [19],
    },
    {
      file: 'tax_calc.py',
      functionName: 'annual_tax',
      kind: 'normal',
      name: { en: 'Income spanning three tax brackets', id: 'Penghasilan yang mencakup tiga lapisan pajak' },
      args: [360000],
    },
    {
      file: 'tax_calc.py',
      functionName: 'annual_tax',
      kind: 'edge',
      name: { en: 'Income at the tax-free allowance pays nothing', id: 'Penghasilan setara batas bebas pajak tidak dikenai pajak' },
      args: [54000],
    },
    {
      file: 'tax_calc.py',
      functionName: 'pension_contribution',
      kind: 'edge',
      name: { en: 'Pension contribution is capped at 400', id: 'Iuran pensiun dibatasi maksimal 400' },
      args: [12000],
    },
    {
      file: 'tax_calc.py',
      functionName: 'health_deduction',
      kind: 'normal',
      name: { en: 'Managers pay the double health deduction', id: 'Manajer membayar potongan kesehatan ganda' },
      args: ['manager'],
    },
    {
      file: 'tax_calc.py',
      functionName: 'net_pay',
      kind: 'normal',
      name: { en: 'Net pay for a staff member earning 8,450 gross', id: 'Gaji bersih staf dengan gaji kotor 8.450' },
      args: [8450.75, 7000, 'staff'],
    },
    {
      file: 'run_payroll.py',
      functionName: 'apply_adjustments',
      kind: 'normal',
      name: { en: 'HR bonus and deduction expressions are applied', id: 'Ekspresi bonus dan potongan dari HR diterapkan' },
      args: [
        5200,
        [
          { kind: 'bonus', amount_expr: '0.02 * 5200' },
          { kind: 'deduction', amount_expr: '150' },
        ],
      ],
    },
    {
      file: 'run_payroll.py',
      functionName: 'gross_pay',
      kind: 'normal',
      name: { en: 'Pro-rated gross pay with overtime, bonus and meals', id: 'Gaji kotor prorata dengan lembur, bonus, dan uang makan' },
      args: [{ id: 17, name: 'Sari', grade: 'staff', base_salary: '6200', days_present: '21', ot_minutes: 310, holiday_minutes: 0 }, 22],
    },
    {
      file: 'export_csv.py',
      functionName: 'format_amount',
      kind: 'normal',
      name: { en: 'Amounts are written with two decimals', id: 'Nominal ditulis dengan dua desimal' },
      args: [1234.5],
    },
  ],
};
