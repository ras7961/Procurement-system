#!/usr/bin/env python3
"""
Writes SYNTHETIC procurement documents (no real supplier or personal data) for the Stage 21 AI validation: a Word technical proposal, an Excel
price workbook, a CSV bill of quantities, a PDF, and corrupted / spoofed / unsupported files that the upload must refuse.
The Amharic PDF comes from `node scripts/ai/make-amharic-pdf.cjs OUTPUT.pdf`.
Usage: python3 scripts/ai/make-synthetic-bid-documents.py OUTPUT_DIR      (needs: pip install python-docx openpyxl reportlab)
"""
import csv
import os
import sys

import docx
import openpyxl
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

out = sys.argv[1] if len(sys.argv) > 1 else "synthetic-bid-documents"
os.makedirs(out, exist_ok=True)
p = lambda name: os.path.join(out, name)

d = docx.Document()
d.add_heading("Technical Proposal - Medical Equipment Supply (SYNTHETIC)", 1)
d.add_paragraph("Supplier BID-DEMO offers five diagnostic kits per health centre, with a two-year manufacturer warranty and on-site staff training in week 3.")
t = d.add_table(rows=3, cols=3)
for i, row in enumerate([("Item", "Qty", "Unit price"), ("Digital BP monitor", "25", "4200"), ("Pulse oximeter", "25", "1800")]):
    for j, cell in enumerate(row):
        t.cell(i, j).text = cell
d.add_paragraph("Delivery: 45 days after contract signature. Manufacturer authorisation letter attached.")
d.save(p("technical-proposal.docx"))

wb = openpyxl.Workbook()
ws = wb.active
ws.title = "Prices"
for row in (["Item", "Qty", "Unit price", "Total"], ["Digital BP monitor", 25, 4200, "=B2*C2"], ["Pulse oximeter", 25, 1800, "=B3*C3"], ["Training", "1", 50000, 50000]):
    ws.append(row)
wb.save(p("financial-offer.xlsx"))  # NOTE: formulas have no cached value until the file is opened and saved in Excel

with open(p("bill-of-quantities.csv"), "w", newline="") as f:
    csv.writer(f).writerows([["item", "qty", "unit_price"], ["Digital BP monitor", 25, 4200], ["Pulse oximeter", 25, 1800], ["Stethoscope", 50, 350]])

c = canvas.Canvas(p("warranty-statement.pdf"), pagesize=A4)
c.setFont("Helvetica", 12)
for i, line in enumerate(["Warranty statement (SYNTHETIC)", "The supplier guarantees all equipment for twenty-four months from delivery.", "Spare parts available for five years. Delivery within 45 days."]):
    c.drawString(60, 780 - i * 20, line)
c.save()

open(p("corrupt.docx"), "wb").write(b"PK\x03\x04 this is not a real zip package")
open(p("fake.pdf"), "wb").write(b"This is plain text pretending to be a PDF")
open(p("malware-sim.exe"), "wb").write(b"MZ fake executable bytes")
open(p("scan-image.pdf"), "wb").write(b"%PDF-1.4\n%fake scanned pdf with no text\n%%EOF\n")
print("wrote synthetic documents to", out)
