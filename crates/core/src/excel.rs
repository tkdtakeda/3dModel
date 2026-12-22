//! 使用資材の一覧を Excel のブックにする。
use crate::bom::Bom;
use crate::model::{Project, Res, UserError};
use rust_xlsxwriter::{Color, Format, FormatAlign, FormatBorder, Workbook, XlsxError};

pub fn materials(project: &Project, bom: &Bom, date: &str) -> Res<Vec<u8>> {
    write(project, bom, date).map_err(|e| UserError::new(format!("Excel の表を作れませんでした（{e}）")))
}

fn write(project: &Project, bom: &Bom, date: &str) -> Result<Vec<u8>, XlsxError> {
    let mut book = Workbook::new();
    let s = book.add_worksheet();
    s.set_name("使用資材")?;
    let text = Format::new().set_num_format("@").set_border(FormatBorder::Thin).set_align(FormatAlign::VerticalCenter);
    let num = Format::new().set_num_format("#,##0").set_border(FormatBorder::Thin);
    let head = Format::new().set_bold().set_border(FormatBorder::Thin).set_background_color(Color::RGB(0xDBE9F5)).set_align(FormatAlign::Center);
    let title = Format::new().set_bold().set_font_size(14);

    s.write_with_format(0, 0, format!("使用資材の一覧　{}", project.name), &title)?;
    let mut info = vec![format!("梱包数：{}", bom.quantity)];
    for (k, v) in [("図番", &project.meta.drawing_no), ("作成", &project.meta.author)] {
        if !v.is_empty() {
            info.push(format!("{k}：{v}"));
        }
    }
    info.push(format!("日付：{date}"));
    s.write(1, 0, info.join("　"))?;
    let cols = [("品名", 34.), ("品番・資材コード", 18.), ("寸法 (mm)", 24.), ("1 梱包の数", 11.), ("合計", 10.), ("単位", 7.), ("備考", 34.)];
    for (i, (h, w)) in cols.iter().enumerate() {
        s.write_with_format(3, i as u16, *h, &head)?;
        s.set_column_width(i as u16, *w)?;
    }
    for (i, l) in bom.lines.iter().enumerate() {
        let r = i as u32 + 4;
        // 品番は文字として書く（先頭の 0 が消えないように）
        for (c, v) in [(0, &l.name), (1, &l.material.code), (2, &l.size), (5, &l.material.unit), (6, &l.material.note)] {
            s.write_string_with_format(r, c, v, &text)?;
        }
        s.write_with_format(r, 3, l.count, &num)?;
        s.write_with_format(r, 4, l.total, &num)?;
    }
    s.set_freeze_panes(4, 0)?;
    s.set_landscape().set_paper_size(9).set_print_fit_to_pages(1, 0);
    book.save_to_buffer()
}
